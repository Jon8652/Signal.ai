import { registerRootComponent } from 'expo';
import { StatusBar } from 'expo-status-bar';
import { initialWindowMetrics, SafeAreaProvider } from 'react-native-safe-area-context';
import Home from './app/index';
import { SystemThemeProvider, useAppTheme } from './components/ui';

// All five Android tabs live in Home. A native navigation stack adds a second
// screen mount at startup without providing any routes between these tabs.
function MainScreen() {
  const { mode } = useAppTheme();
  return <><StatusBar style={mode === 'dark' ? 'light' : 'dark'} /><Home /></>;
}

function AndroidApp() {
  return <SafeAreaProvider initialMetrics={initialWindowMetrics}>
    <SystemThemeProvider><MainScreen /></SystemThemeProvider>
  </SafeAreaProvider>;
}

registerRootComponent(AndroidApp);
