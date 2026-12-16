import CryptoKit
import Foundation
import UserNotifications

// iOS notification service extension reference implementation (ADR-115).
//
// Compiles into the app's NSE target in the provisioned dev build (it is
// not part of the Expo Go / web preview build). The relay sends ciphertext
// plus an empty placeholder alert with `mutable-content`; this extension
// decrypts the envelope to the device key and substitutes the real alert
// before anything is shown. The decrypted deep link rides in `userInfo`
// so the app can open the matching screen on tap.
//
// Envelope: v1.<ephemeral SPKI b64url>.<iv b64url>.<ciphertext b64url>
// Key: HKDF-SHA256(shared ES256 ECDH secret, salt = 32 zero bytes,
//      info = "PostdotPush1" || ephemeral SPKI || receiver SPKI) -> AES-256-GCM.
// Keep byte-compatible with `apps/api/src/modules/notifications/push-crypto.ts`.

private struct PushPlaintext: Decodable {
    let title: String
    let body: String
    let url: String
    let severity: String
    let kind: String
}

final class NotificationService: UNNotificationServiceExtension {
    private var contentHandler: ((UNNotificationContent) -> Void)?
    private var bestAttempt: UNMutableNotificationContent?
    private var didComplete = false

    /// The system calls the handler exactly once; guard every path
    /// (success, fallback, and time-will-expire) through here.
    private func complete(with content: UNNotificationContent) {
        guard !didComplete else { return }
        didComplete = true
        contentHandler?(content)
    }

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        self.contentHandler = contentHandler
        let bestAttempt = request.content.mutableCopy() as? UNMutableNotificationContent
        self.bestAttempt = bestAttempt

        guard
            let attempt = bestAttempt,
            let ciphertext = request.content.userInfo["ciphertext"] as? String,
            let plaintext = decrypt(envelope: ciphertext)
        else {
            complete(with: bestAttempt?.copy() as? UNNotificationContent ?? request.content)
            return
        }

        attempt.title = plaintext.title
        attempt.body = plaintext.body
        if var userInfo = attempt.userInfo as? [AnyHashable: Any] {
            userInfo["postdotUrl"] = plaintext.url
            attempt.userInfo = userInfo
        }
        complete(with: attempt.copy() as? UNNotificationContent ?? attempt)
    }

    override func serviceExtensionTimeWillExpire() {
        if let bestAttempt {
            complete(with: bestAttempt.copy() as? UNNotificationContent ?? bestAttempt)
        }
    }

    private func decrypt(envelope: String) -> PushPlaintext? {
        // The device private key is stored in the shared keychain group by
        // the app at registration time (see native/README.md).
        guard let keyData = sharedKeychainPrivateKey(),
            let privateKey = try? P256.KeyAgreement.PrivateKey(rawRepresentation: keyData),
            let plaintext = try? decode(envelope: envelope, privateKey: privateKey)
        else { return nil }
        return plaintext
    }

    private func sharedKeychainPrivateKey() -> Data? {
        // Written by PostdotPushModule.storeDeviceKeys at registration
        // (shared access group, AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, so
        // the extension can read it while the app is asleep).
        keychainRead(account: "postdot.push.privateScalar")
    }

    private func keychainRead(account: String) -> Data? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: "app.postdot.mobile.shared",
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess else { return nil }
        return result as? Data
    }

    private func decode(
        envelope: String,
        privateKey: P256.KeyAgreement.PrivateKey
    ) throws -> PushPlaintext {
        let parts = envelope.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4, parts[0] == "v1" else {
            throw PushDecryptError.invalidEnvelope
        }
        let ephemeralPublicKey = try P256.KeyAgreement.PublicKey(
            x963Representation: base64UrlDecode(String(parts[1]))
        )
        let sharedSecret = try privateKey.sharedSecretFromKeyAgreement(with: ephemeralPublicKey)
        let ephemeralData = try ephemeralPublicKey.spkiRepresentation()
        guard let devicePublicData = sharedKeychainPublicKey() else {
            throw PushDecryptError.missingDeviceKey
        }
        var info = Data("PostdotPush1".utf8)
        info.append(ephemeralData)
        info.append(devicePublicData)
        let derived = sharedSecret.hkdfDerivedSymmetricKey(
            using: SHA256.self,
            salt: Data(count: 32),
            sharedInfo: info,
            outputByteCount: 32
        )
        let nonce = try AES.GCM.Nonce(data: base64UrlDecode(String(parts[2])))
        // WebCrypto AES-GCM appends the 16-byte tag to the ciphertext.
        let combined = base64UrlDecode(String(parts[3]))
        guard combined.count > 16 else { throw PushDecryptError.invalidEnvelope }
        let sealedBox = try AES.GCM.SealedBox(
            nonce: nonce,
            ciphertext: combined.dropLast(16),
            tag: combined.suffix(16)
        )
        let plaintextData = try AES.GCM.open(sealedBox, using: derived)
        return try JSONDecoder().decode(PushPlaintext.self, from: plaintextData)
    }

    private func sharedKeychainPublicKey() -> Data? {
        keychainRead(account: "postdot.push.publicSpki")
    }
}

private enum PushDecryptError: Error {
    case invalidEnvelope
    case missingDeviceKey
}

private func base64UrlDecode(_ text: String) -> Data {
    var padded = text.replacingOccurrences(of: "-", with: "+")
        .replacingOccurrences(of: "_", with: "/")
    while padded.count % 4 != 0 { padded.append("=") }
    return Data(base64Encoded: padded) ?? Data()
}

extension P256.KeyAgreement.PublicKey {
    func spkiRepresentation() throws -> Data {
        // SPKI wraps the 65-byte uncompressed point: SEQUENCE (Algorithm
        // Identifier: ecPublicKey + prime256v1, then BIT STRING header
        // 03 42 00) = 26-byte prefix + 65-byte point = 91 bytes total.
        // Canonical hex lives in native/p256-spki-prefix.hex and is
        // cross-checked against WebCrypto exports in push-crypto.test.ts.
        // p256-spki-prefix:start
        var prefix = Data([
            0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x02, 0x01, 0x06,
            0x08, 0x2A, 0x86, 0x48, 0xCE, 0x3D, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
        ])
        // p256-spki-prefix:end
        prefix.append(x963Representation)
        return prefix
    }
}
