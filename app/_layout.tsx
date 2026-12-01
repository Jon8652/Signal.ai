import { DarkTheme, DefaultTheme, ThemeProvider } from '@react-navigation/native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SystemThemeProvider, useAppTheme } from '../components/ui';

function Navigator() {
  const { mode, color } = useAppTheme();
  return <ThemeProvider value={mode === 'dark' ? DarkTheme : DefaultTheme}>
    <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: color.paper } }} />
  </ThemeProvider>;
}

export default function Layout() {
  return <SystemThemeProvider><Navigator /></SystemThemeProvider>;
}
