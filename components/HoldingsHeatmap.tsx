import { memo, useMemo } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { Instrument } from '../lib/domain';
import { changeText, heatColor, heatInk, type Portfolio } from '../lib/portfolio';
import { layoutTreemap, weightText } from '../lib/treemap';

export function useHeatmapLayout(tiles: Portfolio['tiles'], width: number) {
  const scale = Math.max(1, useWindowDimensions().fontScale);
  const height = Math.round(Math.max(156, Math.min(360, width * 0.65 + tiles.length * 5)));
  const cells = useMemo(() => {
    const frames = layoutTreemap(tiles, width, height);
    return tiles.map(({ item, change, weight }, index) => {
      const frame = frames[index];
      const labelled = frame.width >= 59 * scale && frame.height >= 44 * scale;
      const roomy = frame.width >= 84 * scale && frame.height >= 75 * scale;
      const move = changeText(change);
      const allocation = weightText(weight);
      const fill = heatColor(change);
      return {
        item, frame, labelled, roomy, move, allocation,
        fill, ink: heatInk(fill),
        label: item.symbol + ', ' + allocation + ' portfolio weight, ' +
          (change === null ? 'day change unavailable' : move + ' daily change'),
      };
    });
  }, [tiles, width, height, scale]);
  return { cells, height };
}

type MapProps = ReturnType<typeof useHeatmapLayout> & { width: number; onOpen: (item: Instrument) => void };

export const HoldingsHeatmap = memo(function HoldingsHeatmap({ cells, height, width, onOpen }: MapProps) {
  return (
      <View style={[styles.map, { width, height }]}>
        {cells.map(({ item, frame, labelled, roomy, move, allocation, fill, ink, label }) => (
          <Pressable key={item.symbol} accessibilityRole="button" accessibilityLabel={label}
            importantForAccessibility={labelled ? 'yes' : 'no-hide-descendants'} aria-hidden={!labelled}
            onPress={() => onOpen(item)}
            style={({ pressed }) => [styles.tile, frame, {
              backgroundColor: fill, opacity: pressed ? 0.78 : 1,
              borderWidth: Math.min(frame.width, frame.height) >= 5 ? 1 : 0,
              paddingHorizontal: labelled ? (roomy ? 10 : 4) : 0,
            }]}>
            {labelled && <>
              <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.ticker, { color: ink, fontSize: roomy ? 19 : 13 }]}>
                {item.symbol}
              </Text>
              <Text adjustsFontSizeToFit numberOfLines={1} style={[styles.change, { color: ink }]}>{move}</Text>
              {roomy && <Text numberOfLines={1} style={[styles.weight, { color: ink }]}>{allocation} weight</Text>}
            </>}
          </Pressable>
        ))}
      </View>
  );
});

export const HeatmapKey = memo(function HeatmapKey({ cells, onOpen }: Pick<MapProps, 'cells' | 'onOpen'>) {
  const small = cells.filter((cell) => !cell.labelled);
  return small.length > 0 && (
        <View style={styles.key}>
          {small.map(({ item, fill, label, allocation, move }) => (
            <Pressable key={item.symbol} accessibilityRole="button" accessibilityLabel={label}
              onPress={() => onOpen(item)} style={styles.keyEntry}>
              <View style={[styles.swatch, { backgroundColor: fill }]} />
              <Text style={styles.keyText}><Text style={styles.keyTicker}>{item.symbol}</Text>  {allocation} weight · {move}</Text>
            </Pressable>
          ))}
        </View>
  );
});

const styles = StyleSheet.create({
  map: { marginVertical: 4, borderRadius: 8, overflow: 'hidden', backgroundColor: '#172B26' },
  tile: { position: 'absolute', justifyContent: 'center', overflow: 'hidden', borderColor: '#172B26' },
  ticker: { fontWeight: '800', letterSpacing: 0.3 },
  change: { fontSize: 13, fontWeight: '600', fontVariant: ['tabular-nums'] },
  weight: { fontSize: 12, marginTop: 4, fontVariant: ['tabular-nums'] },
  key: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 16 },
  keyEntry: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, maxWidth: '100%' },
  swatch: { width: 10, height: 10, borderRadius: 2, borderWidth: 1, borderColor: '#779186' },
  keyText: { color: '#D7E6DE', fontSize: 13, flexShrink: 1 },
  keyTicker: { fontWeight: '700', color: '#FFF' },
});
