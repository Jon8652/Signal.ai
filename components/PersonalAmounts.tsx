import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { AppState, Platform, Pressable, Text } from 'react-native';
import { useAppTheme } from './ui';

// A reveal belongs to one visit. Changing the token also masks mounted,
// memoized screens that React keeps alive for fast tab switches.
const Visit = createContext<object | null>(null);
export function AmountPrivacy({ enabled, screen, children }: { enabled: boolean; screen: string; children: ReactNode }) {
  const [epoch, reset] = useState(0);
  useLayoutEffect(() => {
    if (!enabled) return;
    const hide = () => reset(n => n + 1);
    const change = AppState.addEventListener('change', state => { if (state !== 'active') hide(); });
    const blur = Platform.OS === 'android' ? AppState.addEventListener('blur', hide) : null;
    return () => { change.remove(); blur?.remove(); };
  }, [enabled]);
  const visit = useMemo(() => enabled ? { screen, epoch } : null, [screen, epoch, enabled]);
  return <Visit.Provider value={visit}>{children}</Visit.Provider>;
}

// Never mount masked text or form fields in the accessibility tree.
export function PersonalAmounts({ label, children, publicOnly }: { label: string; children: ReactNode; publicOnly?: boolean }) {
  const visit = useContext(Visit);
  const [shown, setShown] = useState<object | null>(null);
  const { s } = useAppTheme();
  if (!visit || publicOnly) return <>{children}</>;
  const open = shown === visit;
  return <>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }}
      accessibilityLabel={(open ? 'Hide ' : 'Reveal ') + label} onPress={() => setShown(open ? null : visit)}
      style={{ minHeight: 44, justifyContent: 'center' }}>
      <Text style={s.link}>{open ? 'Hide amounts' : '••••  Tap to reveal'}</Text>
    </Pressable>
    {open && children}
  </>;
}
