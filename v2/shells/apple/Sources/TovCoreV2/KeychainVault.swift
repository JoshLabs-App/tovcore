import Foundation
import Security

enum KeychainVault {
    private static let service = "com.joshlabs.tovcore.v2"
    private static let sharedKey = "__shared_passport__"
    private static let sharedAccessGroup = "YOUR_APPLE_TEAM_ID.me.askbible.shared"
    private static let sharedService = "me.askbible.passport.v1"
    private static let sharedAccount = "active_session"

    private static func sharedBaseQuery() -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrAccessGroup as String: sharedAccessGroup,
            kSecAttrService as String: sharedService,
            kSecAttrAccount as String: sharedAccount
        ]
    }

    static func save(key: String, value: String) {
        if key == sharedKey {
            guard let data = value.data(using: .utf8) else { return }
            SecItemDelete(sharedBaseQuery() as CFDictionary)
            var q = sharedBaseQuery()
            q[kSecValueData as String] = data
            q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            SecItemAdd(q as CFDictionary, nil)
            return
        }
        guard let data = value.data(using: .utf8) else { return }
        delete(key: key)
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock
        ]
        SecItemAdd(query as CFDictionary, nil)
    }

    static func load(key: String) -> String? {
        if key == sharedKey {
            var q = sharedBaseQuery()
            q[kSecReturnData as String] = true
            q[kSecMatchLimit as String] = kSecMatchLimitOne
            var item: CFTypeRef?
            let status = SecItemCopyMatching(q as CFDictionary, &item)
            guard status == errSecSuccess, let data = item as? Data else { return nil }
            return String(data: data, encoding: .utf8)
        }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        guard status == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete(key: String) {
        if key == sharedKey {
            let tomb: [String: Any] = [
                "signedOut": true,
                "updatedAtMs": Int64(Date().timeIntervalSince1970 * 1000)
            ]
            SecItemDelete(sharedBaseQuery() as CFDictionary)
            if let data = try? JSONSerialization.data(withJSONObject: tomb) {
                var q = sharedBaseQuery()
                q[kSecValueData as String] = data
                q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
                SecItemAdd(q as CFDictionary, nil)
            }
            return
        }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: key
        ]
        SecItemDelete(query as CFDictionary)
    }
}
