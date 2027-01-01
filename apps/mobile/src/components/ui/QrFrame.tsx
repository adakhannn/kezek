import { StyleSheet, Text, View } from 'react-native';

import { colors } from '../../constants/colors';
import { radii, space, typeScale } from '../../constants/theme';
import Logo from '../Logo';
import QrCode from './QrCode';

const { ground, plate, letters } = colors.brand.sign;

/** A QR code on the amber sign of Kelchi, as the website's QrFrame: the code itself stays black on white. */
export default function QrFrame({ name, place, ...code }: { value: string; size?: number; label: string; testID?: string; /** Whose code it is. */ name?: string | null; /** Where they work. */ place?: string | null }) {
    return (
        <View style={styles.ground}>
            <View style={styles.plate}>
                <View style={styles.code}><QrCode {...code} /></View>
                {name ? <Text style={[styles.name, { maxWidth: code.size }]}>{name}</Text> : null}
                {place ? <Text style={[styles.place, { maxWidth: code.size }]}>{place}</Text> : null}
            </View>
            <Logo />
        </View>
    );
}

const styles = StyleSheet.create({
    ground: { alignItems: 'center', gap: space.sm, padding: space.sm, paddingBottom: space.md, borderRadius: radii.card, backgroundColor: ground },
    plate: { alignItems: 'center', gap: space.xs, padding: space.sm, borderRadius: radii.md, backgroundColor: plate },
    // QrCode leaves two empty dots around the code; the white of this square makes them four.
    code: { padding: space.md, borderRadius: radii.sm, backgroundColor: '#ffffff' },
    name: { ...typeScale.headline, color: letters, textAlign: 'center' },
    place: { ...typeScale.label, color: letters, textAlign: 'center' },
});
