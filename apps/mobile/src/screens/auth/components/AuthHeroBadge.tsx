import { StyleSheet, View } from 'react-native';

import Logo from '../../../components/Logo';

/**
 * The brand at the top of the sign-in (client design §4.8): the sign with «Kelchi». The wordmark picture
 * already carries the sign, so it is drawn once, 48 high (not the sign twice).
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
