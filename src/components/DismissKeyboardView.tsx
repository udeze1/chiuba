import { Keyboard, Pressable, type ViewProps } from "react-native";

// Single global "tap outside an input to dismiss the keyboard" behavior,
// matching native iOS/Android UX — wrap once at the app root (App.tsx)
// rather than adding this to every screen individually.
//
// Pressable (not TouchableWithoutFeedback) is used deliberately: it's backed
// by a real native view, so it works correctly wrapping arbitrary React
// trees (context providers, navigators) the way TouchableWithoutFeedback's
// child-cloning approach doesn't reliably support. onPress only fires for an
// actual tap (touch down + release with no significant movement) — a
// scroll drag is handed to the ScrollView's own pan responder instead, and a
// tap on any nested Touchable/Button/TextInput claims the responder before
// it ever bubbles up here, so this never intercepts real interactions.
export function DismissKeyboardView({ children, style, ...rest }: ViewProps & { children: React.ReactNode }) {
  return (
    <Pressable style={[{ flex: 1 }, style]} onPress={Keyboard.dismiss} {...rest}>
      {children}
    </Pressable>
  );
}
