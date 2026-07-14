import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";

const LINKED_BANKS = [
  {
    id: "1",
    bankName: "GTBank",
    accountNumber: "●●●●●●3456",
    accountHolder: "John Doe",
    isDefault: true,
  },
];

const PAYMENT_METHODS = [
  {
    id: "1",
    type: "Visa",
    lastFour: "1234",
  },
];

export function LinkedAccountsScreen({
  navigation,
}: RootStackScreenProps<"LinkedAccounts">) {
  const { tokens } = useTheme();

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text
          style={[typography.screenTitle, { color: tokens.textPrimary, marginLeft: 16 }]}
        >
          Linked Accounts
        </Text>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        <View className="px-5 pt-2">
          <Text style={[typography.body, { color: tokens.textSecondary, marginBottom: 24 }]}>
            Link your bank accounts for easy funding and withdrawals
          </Text>

          {/* Linked Bank Accounts */}
          <Text
            style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 12 }]}
          >
            Linked Bank Accounts
          </Text>

          {LINKED_BANKS.map((bank) => (
            <View
              key={bank.id}
              className="rounded-2xl p-4 mb-3 flex-row items-center"
              style={{ borderWidth: 1, borderColor: tokens.border }}
            >
              <View
                className="h-12 w-12 rounded-full items-center justify-center mr-3"
                style={{ backgroundColor: `${tokens.error}1A` }}
              >
                <Ionicons name="business" size={22} color={tokens.error} />
              </View>
              <View className="flex-1">
                <Text
                  style={[typography.cardTitle, { color: tokens.textPrimary }]}
                >
                  {bank.bankName}
                </Text>
                <Text
                  style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}
                >
                  {bank.accountNumber} {"•"} {bank.accountHolder}
                </Text>
              </View>
              {bank.isDefault && (
                <View
                  className="rounded-lg px-3 py-1.5"
                  style={{
                    borderWidth: 1,
                    borderColor: tokens.border,
                  }}
                >
                  <Text
                    style={[typography.label, { color: tokens.primaryDark }]}
                  >
                    Default
                  </Text>
                </View>
              )}
            </View>
          ))}

          <TouchableOpacity
            activeOpacity={0.7}
            className="flex-row items-center mt-1 mb-6"
          >
            <Ionicons name="add" size={20} color={tokens.primary} />
            <Text
              style={[typography.cardTitle, { color: tokens.primary, marginLeft: 4 }]}
            >
              Link New Account
            </Text>
          </TouchableOpacity>

          {/* Divider */}
          <View
            className="mb-6"
            style={{ height: 1, backgroundColor: tokens.border }}
          />

          {/* Payment Methods */}
          <Text
            style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 12 }]}
          >
            Payment Methods
          </Text>

          {PAYMENT_METHODS.map((method) => (
            <View
              key={method.id}
              className="rounded-2xl p-4 mb-3 flex-row items-center"
              style={{ borderWidth: 1, borderColor: tokens.border }}
            >
              <View
                className="h-12 w-12 rounded-full items-center justify-center mr-3"
                style={{ backgroundColor: tokens.surface }}
              >
                <Ionicons name="card" size={22} color={tokens.textPrimary} />
              </View>
              <View className="flex-1">
                <Text
                  style={[typography.cardTitle, { color: tokens.textPrimary }]}
                >
                  {method.type} {"●●●●"} {method.lastFour}
                </Text>
              </View>
              <TouchableOpacity activeOpacity={0.7}>
                <Text
                  style={[typography.label, { color: tokens.error }]}
                >
                  Remove
                </Text>
              </TouchableOpacity>
            </View>
          ))}

          <TouchableOpacity
            activeOpacity={0.7}
            className="flex-row items-center mt-1"
          >
            <Ionicons name="add" size={20} color={tokens.primary} />
            <Text
              style={[typography.cardTitle, { color: tokens.primary, marginLeft: 4 }]}
            >
              Add Card
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
