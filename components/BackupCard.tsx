import { useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { localDay } from '../lib/domain';
import { parseBackup, serializeBackup, type PersonalData } from '../lib/backup';
import { chatLibrary, loadPerformanceHistory, loadPositionActivity } from '../lib/storage';
import { Button, Card, Field, errorText, useAppTheme } from './ui';

type Files = {
  chooseDocument(create: boolean, name: string): Promise<string | null>;
  writeBackup(uri: string, contents: string, pass: string): Promise<void>;
  readBackup(uri: string, pass: string): Promise<string>;
};
const files = requireOptionalNativeModule<Files>('SignalPersonalFiles');

export function BackupCard({ data, onRestore }: { data: PersonalData; onRestore: (v: PersonalData) => Promise<void> }) {
  const { s } = useAppTheme();
  const [mode, setMode] = useState<'export' | 'import'>();
  const [password, pass] = useState(''), [confirmation, confirm] = useState('');
  const [preview, setPreview] = useState<PersonalData>(), [message, say] = useState('');
  const [busy, setBusy] = useState(false), locked = useRef(false);
  function reset() { setMode(undefined); pass(''); confirm(''); setPreview(undefined); }
  async function act() {
    if (locked.current) return;
    setBusy(true); locked.current = true; say('');
    try {
      if (!files) throw Error('File backup is available in the Android app.');
      if (preview) {
        await onRestore(preview); reset(); say('Backup restored.'); return;
      }
      const writing = mode === 'export';
      if (!password) throw Error('Enter the backup passphrase.');
      if (writing && (password.length < 10 || password !== confirmation))
        throw Error('Enter matching passphrases of at least 10 characters.');
      const contents = writing ? serializeBackup({ ...data, performance: await loadPerformanceHistory(), activity: await loadPositionActivity(),
        savedChats: await chatLibrary.exportAll() }) : undefined;
      const uri = await files.chooseDocument(writing, 'Signal.ai-' + localDay() + '.signalbackup');
      if (!uri) return;
      if (contents !== undefined) {
        await files.writeBackup(uri, contents, password);
        reset(); say('Encrypted backup saved.');
      } else {
        setPreview(parseBackup(await files.readBackup(uri, password))); pass('');
      }
    } catch (e) { say(errorText(e)); }
    finally { locked.current = false; setBusy(false); }
  }
  return <Card>
    <Text style={s.sub}>Backup and restore</Text>
    {!mode ? <>
      <Text style={s.small}>Back up your portfolio, watchlist, preferences and starred chats, including every saved reply and source. API keys stay on this phone.</Text>
      <Button secondary label="Export encrypted backup" onPress={() => { say(''); setMode('export'); }} />
      <Button secondary label="Import information" onPress={() => { say(''); setMode('import'); }} />
    </> : <View style={{ gap: 10 }}>
      {preview ? <>
        <Text style={s.text}>{preview.items.filter(i => i.position).length} holdings · {preview.items.filter(i => i.watched).length} watched</Text>
        <Text style={s.small}>Restoring replaces holdings, position activity, watchlist and saved preferences. This backup contains {preview.activity?.length ?? 0} position activity entries.</Text>
        <Text style={s.small}>{preview.savedChats === undefined ? 'This older backup leaves your starred chats in place.' :
          'Your saved chats will be replaced with ' + preview.savedChats.length + ' starred conversations from this backup.'}</Text>
      </> : <>
        <Text style={s.small}>{mode === 'export' ? 'Keep this passphrase somewhere safe. You’ll need it to restore on another phone.' : 'Enter the passphrase for your backup, then choose the file.'}</Text>
        <Field label="Backup passphrase" secureTextEntry autoCapitalize="none" maxLength={512} editable={!busy} value={password} onChangeText={pass} />
        {mode === 'export' && <Field label="Confirm passphrase" secureTextEntry autoCapitalize="none" maxLength={512} editable={!busy} value={confirmation} onChangeText={confirm} />}
      </>}
      <Button label={busy ? 'Working…' : preview ? 'Replace and restore' : mode === 'export' ? 'Save backup file' : 'Choose backup file'} disabled={busy} onPress={act} />
      <Button secondary label="Cancel" disabled={busy} onPress={() => { reset(); say(''); }} />
    </View>}
    {!!message && <Text accessibilityLiveRegion="polite" style={s.small}>{message}</Text>}
  </Card>;
}
