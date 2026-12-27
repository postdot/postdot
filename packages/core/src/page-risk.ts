// cspell:disable
/**
 * Buttons that delete, lock out or pay (SPEC-031). Apart from the other rules, because the extension
 * puts this code in pages, as a single file.
 */

/** What a control does that cannot be undone, or that is the person's alone. */
export type PageRisk = 'destructive' | 'payment'

/**
 * Words of buttons, in the languages of Studio. They catch the ordinary ones: a site that wants to
 * hide a deletion behind another word can, on its own pages, delete without being asked anyway.
 */
const destructive = [
    'delete|remove|erase|destroy|discard|deactivate|disable|close (?:my |your |the )?account|terminate|revoke|reset|unpublish|ban|block|leave (?:the )?(?:group|community|team)|transfer ownership|change (?:my |your )?(?:password|e-?mail)|(?:update|save|set) (?:new )?password|two[- ]factor|2fa',
    'supprimer|effacer|retirer|désactiver|fermer (?:mon |votre |le )?compte|révoquer|réinitialiser|bannir|bloquer|quitter le groupe|(?:changer|modifier) (?:mon |votre |le )?mot de passe|double authentification',
    'löschen|entfernen|deaktivieren|konto schließen|widerrufen|zurücksetzen|sperren|passwort ändern',
    'eliminar|borrar|quitar|desactivar|cerrar (?:mi |tu |la )?cuenta|revocar|restablecer|bloquear|cambiar (?:la )?contraseña',
    'elimina(?:re)?|cancella(?:re)?|rimuovi|rimuovere|disattiva(?:re)?|chiudi account|revoca(?:re)?|reimposta(?:re)?|blocca(?:re)?|cambia(?:re)? password',
    'excluir|apagar|remover|desativar|encerrar conta|revogar|redefinir|alterar (?:a )?(?:senha|palavra-passe)',
    'verwijderen|wissen|uitschakelen|deactiveren|account sluiten|intrekken|blokkeren|wachtwoord wijzigen',
    'usuń|skasuj|dezaktywuj|zamknij konto|odwołaj|zresetuj|zablokuj|zmień hasło',
    'удалить|стереть|отключить|деактивировать|закрыть (?:аккаунт|уч[её]тную запись)|отозвать|сбросить|заблокировать|(?:сменить|изменить) пароль',
    'sil|kaldır|devre dışı bırak|hesabı kapat|iptal et|sıfırla|engelle|parolayı değiştir|şifreyi değiştir',
    'hapus|nonaktifkan|tutup akun|cabut|atur ulang|blokir|ubah (?:kata sandi|sandi)',
    'xóa|xoá|gỡ bỏ|vô hiệu hóa|đóng tài khoản|thu hồi|đặt lại|chặn|đổi mật khẩu',
].join('|')
const destructiveAnywhere =
    /削除|消去|無効に|アカウントを閉じ|退会|取り消|リセット|ブロック|パスワードを?変更|삭제|제거|비활성화|탈퇴|계정 해지|철회|초기화|차단|비밀번호 변경|删除|移除|停用|注销|撤销|重置|屏蔽|拉黑|更改密码|修改密码|ลบ|ปิดใช้งาน|ปิดบัญชี|เพิกถอน|รีเซ็ต|บล็อก|เปลี่ยนรหัสผ่าน|हटाएँ|हटाएं|मिटाएँ|निष्क्रिय|खाता बंद|रीसेट|ब्लॉक|पासवर्ड बदलें|حذف|إزالة|تعطيل|إغلاق الحساب|إلغاء الحساب|إعادة تعيين|حظر|تغيير كلمة المرور|پاک کردن|غیرفعال|بستن حساب|بازنشانی|مسدود|تغییر گذرواژه|تغییر رمز|حذف کریں|مٹائیں|غیر فعال|اکاؤنٹ بند|بلاک|پاس ورڈ تبدیل/

const payment =
    'pay|pay now|buy|buy now|purchase|check ?out|place (?:my |your |the )?order|subscribe for|donate|payer|acheter|commander|passer (?:la )?commande|bezahlen|kaufen|jetzt kaufen|zahlungspflichtig bestellen|pagar|comprar|realizar pedido|paga(?:re)?|acquista(?:re)?|finalizar compra|betalen|kopen|bestellen|zapłać|kup|kupuję|оплатить|купить|оформить заказ|öde|satın al|bayar|beli|thanh toán|mua'
const paymentAnywhere =
    /支払|購入|注文を確定|결제|구매|주문하기|支付|付款|购买|提交订单|ชำระเงิน|ซื้อ|भुगतान|खरीदें|ادفع|الدفع|شراء|پرداخت|خرید|ادائیگی|خریدیں/

const word = (words: string) =>
    new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu')
const destructiveWord = word(destructive)
const paymentWord = word(payment)

/** What the name of a control says about it. */
export function pageRisk(name: string): PageRisk | null {
    if (paymentWord.test(name) || paymentAnywhere.test(name)) return 'payment'
    return destructiveWord.test(name) || destructiveAnywhere.test(name) ? 'destructive' : null
}

/** Whether the person's own words ask for something that cannot be undone. */
export const asksToDestroy = (text: string): boolean =>
    destructiveWord.test(text) ||
    destructiveAnywhere.test(text) ||
    // What people write to somebody, where a button has the infinitive.
    word(
        'supprime|supprimez|efface|effacez|retire|retirez|désactive|lösche|entferne|borra|elimina|quita|apaga|exclui|remove|verwijder|usuń|удали'
    ).test(text)
