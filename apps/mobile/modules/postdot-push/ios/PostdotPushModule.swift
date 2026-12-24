import CryptoKit
import ExpoModulesCore
import Foundation
import Security
import UIKit
import UserNotifications

// PostdotPush native module (iOS half of ADR-115 review High 1 / Medium 12).
//
// Responsibilities:
// - Mirror the device key into the shared keychain access group at
//   AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, where the notification service
//   extension reads it while the app is asleep. The JS SecureStore copy
//   (same group) serves foreground decryption; this copy is what makes
//   the asleep path work, so storage here is not a no-op.
// - Capture the APNs device token (app-delegate subscriber below) into
//   the same group so JS can register it on sign-in and on foreground.
//   FCM/APNs token rotation is therefore picked up without JS running.
//
// Account names are the contract with PostdotNotificationService.swift:
//   postdot.push.privateScalar, postdot.push.publicSpki, postdot.push.apnsToken

private let accessGroup = "app.postdot.mobile.shared"
private let privateScalarAccount = "postdot.push.privateScalar"
private let publicSpkiAccount = "postdot.push.publicSpki"
private let apnsTokenAccount = "postdot.push.apnsToken"

private func keychainQuery(account: String) -> [String: Any] {
    [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrAccount as String: account,
        kSecAttrAccessGroup as String: accessGroup,
    ]
}

private func keychainStore(account: String, data: Data) {
    var query = keychainQuery(account: account)
    SecItemDelete(query as CFDictionary)
    query[kSecValueData as String] = data
    query[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    SecItemAdd(query as CFDictionary, nil)
}

private func keychainRead(account: String) -> Data? {
    var query = keychainQuery(account: account)
    query[kSecReturnData as String] = true
    query[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: AnyObject?
    let status = SecItemCopyMatching(query as CFDictionary, &result)
    guard status == errSecSuccess else { return nil }
    return result as? Data
}

private func base64UrlDecode(_ text: String) -> Data {
    var padded = text.replacingOccurrences(of: "-", with: "+")
        .replacingOccurrences(of: "_", with: "/")
    while padded.count % 4 != 0 { padded.append("=") }
    return Data(base64Encoded: padded) ?? Data()
}

private func base64UrlEncode(_ data: Data) -> String {
    data.base64EncodedString()
        .replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_")
        .replacingOccurrences(of: "=", with: "")
}

public class PostdotPushTokenSubscriber: ExpoAppDelegateSubscriber {
    public func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
        keychainStore(account: apnsTokenAccount, data: Data(hex.utf8))
    }
}

public class PostdotPushModule: Module {
    public func definition() -> ModuleDefinition {
        Name("PostdotPush")

        // JavaScript has no cryptography of its own on a phone.
        AsyncFunction("generateDeviceKeys") { () -> [String: String] in
            let key = P256.KeyAgreement.PrivateKey()
            let point = key.publicKey.rawRepresentation
            let jwk = try JSONSerialization.data(withJSONObject: [
                "kty": "EC",
                "crv": "P-256",
                "d": base64UrlEncode(key.rawRepresentation),
                "x": base64UrlEncode(point.prefix(32)),
                "y": base64UrlEncode(point.suffix(32)),
            ])
            return [
                "publicKey": base64UrlEncode(key.publicKey.derRepresentation),
                "privateKeyJwk": String(decoding: jwk, as: UTF8.self),
            ]
        }

        AsyncFunction("storeDeviceKeys") { (input: [String: String]) in
            if let scalar = input["privateScalarBase64Url"] {
                keychainStore(account: privateScalarAccount, data: base64UrlDecode(scalar))
            }
            if let spki = input["publicSpkiBase64Url"] {
                keychainStore(account: publicSpkiAccount, data: base64UrlDecode(spki))
            }
        }

        AsyncFunction("getPushToken") { () -> String? in
            keychainRead(account: apnsTokenAccount).flatMap { String(data: $0, encoding: .utf8) }
        }

        AsyncFunction("eraseDeviceKeys") {
            for account in [privateScalarAccount, publicSpkiAccount, apnsTokenAccount] {
                SecItemDelete(keychainQuery(account: account) as CFDictionary)
            }
        }

        AsyncFunction("requestPushRegistration") {
            UNUserNotificationCenter.current().requestAuthorization(
                options: [.alert, .badge, .sound]
            ) { granted, _ in
                if granted {
                    DispatchQueue.main.async {
                        UIApplication.shared.registerForRemoteNotifications()
                    }
                }
            }
        }
    }
}
