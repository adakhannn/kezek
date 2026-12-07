import { StyleSheet, View } from 'react-native';

import Logo from '../../../components/Logo';

/**
 * The brand at the top of the sign-in (client design §4.8): the people mark with «Kezek». The
 * wordmark asset already carries the mark, so it is drawn once, 48 high (not the mark twice).
 */
export default function AuthHeroBadge() {
  return (
    <View style={styles.wrap}>
      <Logo variant="wordmark" height={48} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
