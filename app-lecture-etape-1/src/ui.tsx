import { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Book } from './types';

export const colors = {
  background: '#FAF8F4',
  text: '#23211E',
  muted: '#6B665E',
  line: '#E3DED5',
  accent: '#2F5D50',
  danger: '#A63D2F',
};

type ButtonProps = {
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
};

export function Button({ label, onPress, kind = 'primary', disabled = false }: ButtonProps) {
  const color = kind === 'primary' ? '#fff' : kind === 'danger' ? colors.danger : colors.accent;
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        kind === 'primary' && styles.primary,
        (pressed || disabled) && styles.dim,
      ]}>
      <Text style={[styles.buttonText, { color }]}>{label}</Text>
    </Pressable>
  );
}

/** Couverture du livre, ou son titre sur fond uni s'il n'y a pas d'image. */
export function Cover({ book, width }: { book: Book; width: number }) {
  const [failed, setFailed] = useState(false);
  const size = { width, height: width * 1.5 };
  if (!book.coverUrl || failed) {
    return (
      <View style={[styles.cover, styles.noCover, size]}>
        <Text style={[styles.noCoverText, { fontSize: width / 7 }]} numberOfLines={4}>
          {book.title}
        </Text>
      </View>
    );
  }
  return (
    <Image
      source={{ uri: book.coverUrl }}
      style={[styles.cover, size]}
      onError={() => setFailed(true)}
      accessibilityIgnoresInvertColors
    />
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    paddingHorizontal: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { backgroundColor: colors.accent },
  dim: { opacity: 0.6 },
  buttonText: { fontSize: 16, fontWeight: '600' },
  cover: { borderRadius: 4, backgroundColor: colors.line },
  noCover: { backgroundColor: colors.accent, justifyContent: 'center', padding: 4 },
  noCoverText: { color: '#fff', textAlign: 'center' },
});
