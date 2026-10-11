import * as React from 'react';
import { StyleSheet, Text } from 'react-native';
import { FONTS } from '@/lib/fonts';
import { openPrivacyPolicy, openSupport, openTerms } from '@/lib/legalLinks';

/** The agreement line under the sign-in actions. Sits on the fixed-dark landing. */
export function LegalNotice() {
  return (
    <Text style={styles.notice}>
      By continuing you agree to the{' '}
      <Text accessibilityRole="link" style={styles.link} onPress={() => void openTerms()}>
        Terms of service
      </Text>{' '}
      and{' '}
      <Text accessibilityRole="link" style={styles.link} onPress={() => void openPrivacyPolicy()}>
        Privacy policy
      </Text>
      .{' '}
      <Text accessibilityRole="link" style={styles.link} onPress={() => void openSupport()}>
        Contact support
      </Text>
    </Text>
  );
}

const styles = StyleSheet.create({
  notice: {
    marginTop: 12,
    color: '#A1A1AA',
    fontFamily: FONTS.regular,
    fontSize: 12,
    lineHeight: 18,
    textAlign: 'center',
  },
  link: { color: '#E4E4E7', textDecorationLine: 'underline' },
});
