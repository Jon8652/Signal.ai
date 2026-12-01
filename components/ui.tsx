import { createContext, useContext, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, useColorScheme, View, type TextInputProps } from 'react-native';

const light = {
  paper: '#F5F5F0',
  card: '#FFFFFF',
  ink: '#182D28',
  muted: '#52645E',
  line: '#DAE0D9',
  green: '#086548',
  mint: '#E4F2E8',
  red: '#A33839',
  onAccent: '#FFFFFF',
  fieldBorder: '#A6B6AE',
  placeholder: '#5D7066',
};
const dark: typeof light = {
  paper: '#101815',
  card: '#1A2520',
  ink: '#EFF5F0',
  muted: '#B2C3B9',
  line: '#39483F',
  green: '#89D9AF',
  mint: '#263E33',
  red: '#FFA9A4',
  onAccent: '#13281E',
  fieldBorder: '#677C6F',
  placeholder: '#9DADA3',
};
function makeTheme(mode: 'dark' | 'light', color: typeof light) {
  const s = StyleSheet.create({
    page: { flex: 1, backgroundColor: color.paper },
    body: { padding: 20, gap: 16, paddingBottom: 34 },
    row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
    card: {
      backgroundColor: color.card,
      borderWidth: 1,
      borderColor: color.line,
      borderRadius: 16,
      padding: 16,
      gap: 10,
    },
    title: { fontSize: 32, lineHeight: 38, letterSpacing: -1, fontWeight: '700', color: color.ink },
    sub: { fontSize: 19, fontWeight: '700', color: color.ink },
    text: { fontSize: 15, lineHeight: 22, color: color.ink },
    small: { fontSize: 13, lineHeight: 18, color: color.muted },
    label: { fontSize: 12, fontWeight: '700', letterSpacing: 0.7, color: color.muted },
    field: {
      backgroundColor: color.card,
      borderWidth: 1,
      borderColor: color.fieldBorder,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      fontSize: 16,
      color: color.ink,
    },
    rule: { height: 1, backgroundColor: color.line },
    link: { fontSize: 14, color: color.green, fontWeight: '700' },
  });
  return { mode, color, s };
}

const themes = { light: makeTheme('light', light), dark: makeTheme('dark', dark) };
const ThemeContext = createContext(themes.light);
export function SystemThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme();
  return <ThemeContext.Provider value={themes[scheme === 'dark' ? 'dark' : 'light']}>{children}</ThemeContext.Provider>;
}
export function useAppTheme() { return useContext(ThemeContext); }
// Component styles are prepared once for each palette, including on a cold open.
export function themedStyles<T>(create: (theme: typeof themes.light) => T) {
  return { light: create(themes.light), dark: create(themes.dark) };
}
export function Button({
  label,
  onPress,
  secondary,
  disabled,
}: {
  label: string;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
}) {
  const { color } = useAppTheme();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 14,
        borderRadius: 10,
        backgroundColor: secondary ? color.mint : color.green,
        opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
      })}
    >
      <Text style={{ fontWeight: '700', color: secondary ? color.green : color.onAccent }}>{label}</Text>
    </Pressable>
  );
}
export function Field({ label, ...props }: TextInputProps & { label: string }) {
  const { color, s, mode } = useAppTheme();
  return (
    <View style={{ gap: 5 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        autoCorrect={false}
        placeholderTextColor={color.placeholder}
        keyboardAppearance={mode}
        style={s.field}
        {...props}
      />
    </View>
  );
}
export function Card({ children }: { children: ReactNode }) {
  const { s } = useAppTheme();
  return <View style={s.card}>{children}</View>;
}
export function errorText(e: unknown) {
  return e instanceof Error ? e.message : 'The request could not be completed.';
}
