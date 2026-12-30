/**
 * Jest setup file for React Native Testing Library
 *
 * Configures mocks and global test utilities
 */

require('@testing-library/jest-native/extend-expect');

// How long findBy… and waitFor look before a test fails: a limit for what never comes, not a measure of speed. In the default second the
// slow single process of CI did not always get through a screen that reads several pages. The module alone, so that a test without screens
// does not load the whole library.
require('@testing-library/react-native/build/config').configure({ asyncUtilTimeout: 5000 });

// A failed `expect(screen.queryByTestId(...)).toBeNull()` prints the element it received. A test
// instance carries its React fiber (`_fiber`: parents, children, props, hooks state), and pretty-format
// walked that whole graph — 100+ ms per failed poll on a small tree, far more on a screen. Inside
// `waitFor` every poll fails until the UI settles, so that formatting starved the event loop: the
// query result and the re-render the test waits for landed late and the 1 s `waitFor` (or the 5 s
// test) ran out on a slower CI runner. The matcher messages now print a host-like element instead:
// `<View testID="favorite-item-…" />` — the assertion itself is unchanged.
{
    const React = require('react');
    const TestRenderer = require('react-test-renderer');
    let probe;
    TestRenderer.act(() => {
        probe = TestRenderer.create(React.createElement('View'));
    });
    const instanceProto = Object.getPrototypeOf(probe.root);
    TestRenderer.act(() => probe.unmount());
    const TEST_JSON = Symbol.for('react.test.json');
    const SHOWN_PROPS = ['testID', 'nativeID', 'accessibilityLabel', 'accessibilityRole'];
    Object.defineProperty(instanceProto, 'toJSON', {
        configurable: true,
        value() {
            const type = typeof this.type === 'string' ? this.type : this.type?.displayName ?? this.type?.name ?? 'Unknown';
            const props = {};
            for (const key of SHOWN_PROPS) if (this.props?.[key] != null) props[key] = this.props[key];
            const text = this.props?.children;
            const children = typeof text === 'string' || typeof text === 'number' ? [String(text)] : null;
            return { $$typeof: TEST_JSON, type, props, children };
        },
    });
}

// Every network result in unit tests must be explicit; never call a real provider.
global.fetch = jest.fn(async () => {
    throw new Error('Unmocked network request in mobile unit test');
});

// Native crypto boundary is replaced by Node crypto; no provider/network calls.
jest.mock('expo-crypto', () => {
    const crypto = require('node:crypto');
    return {
        CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
        getRandomBytesAsync: jest.fn(async count => new Uint8Array(crypto.randomBytes(count))),
        getRandomValues: jest.fn(array => crypto.randomFillSync(array)),
        randomUUID: jest.fn(() => crypto.randomUUID()),
        digestStringAsync: jest.fn(async (_algorithm, value) => crypto.createHash('sha256').update(value).digest('hex')),
        digest: jest.fn(async (_algorithm, value) => {
            const result = crypto.createHash('sha256').update(Buffer.from(value)).digest();
            return result.buffer.slice(result.byteOffset, result.byteOffset + result.byteLength);
        }),
    };
});

// Mock Expo modules
jest.mock('expo-constants', () => ({
    default: {
        expoConfig: {
            extra: {},
        },
        manifest: {
            extra: {},
        },
    },
}));

// The native module rejects keys outside [A-Za-z0-9._-] (KEZEK-MOBILE-3: 'offline:bookings:' broke the
// bookings cache and sign-out). The mock enforces the same rule whatever implementation a test installs:
// mockImplementation/Once (and mockResolvedValue & co., built on them) are wrapped, and the default
// implementation after a reset validates too.
jest.mock('expo-secure-store', () => {
    const INVALID_KEY_MESSAGE =
        'Invalid key provided to SecureStore. Keys must not be empty and contain only alphanumeric characters, ".", "-", and "_".';
    const isValidKey = (key) => typeof key === 'string' && /^[\w.-]+$/.test(key);
    const guarded = (impl) =>
        function guardedSecureStoreCall(key, ...rest) {
            if (!isValidKey(key)) return Promise.reject(new Error(INVALID_KEY_MESSAGE));
            return impl ? impl.call(this, key, ...rest) : undefined;
        };
    const secureStoreFn = () => {
        const fn = jest.fn();
        const mockImplementation = fn.mockImplementation;
        const mockImplementationOnce = fn.mockImplementationOnce;
        fn.mockImplementation = (impl) => mockImplementation(guarded(impl));
        fn.mockImplementationOnce = (impl) => mockImplementationOnce(guarded(impl));
        // Used when no implementation is set (fresh or after mockReset).
        fn._protoImpl = guarded(undefined);
        return fn;
    };
    return {
        getItemAsync: secureStoreFn(),
        setItemAsync: secureStoreFn(),
        deleteItemAsync: secureStoreFn(),
    };
});

// Push notifications: no permission dialog, token or Expo call in unit tests (lib/pushNotifications.ts).
jest.mock('expo-notifications', () => ({
    AndroidImportance: { HIGH: 4 },
    setNotificationHandler: jest.fn(),
    setNotificationChannelAsync: jest.fn(async () => null),
    getPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: true, status: 'undetermined' })),
    requestPermissionsAsync: jest.fn(async () => ({ granted: false, canAskAgain: false, status: 'denied' })),
    getExpoPushTokenAsync: jest.fn(async () => ({ type: 'expo', data: 'ExponentPushToken[unit-test-install]' })),
    getLastNotificationResponseAsync: jest.fn(async () => null),
    clearLastNotificationResponse: jest.fn(),
    addNotificationResponseReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
    addNotificationReceivedListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// A build with every native module; i18n/phoneLocale.ts looks its own up before loading the package.
jest.mock('expo', () => ({
    registerRootComponent: jest.fn(),
    requireNativeModule: jest.fn(() => ({})),
    requireOptionalNativeModule: jest.fn(() => ({})),
}));

// The phone's languages, in order of preference (i18n/phoneLocale.ts); tests override them.
jest.mock('expo-localization', () => ({
    getLocales: jest.fn(() => [{ languageTag: 'ru-RU', languageCode: 'ru' }]),
}));

jest.mock('expo-device', () => ({ isDevice: true, deviceName: 'Unit test phone' }));

jest.mock('expo-web-browser', () => ({
    openBrowserAsync: jest.fn(),
    openAuthSessionAsync: jest.fn(),
    maybeCompleteAuthSession: jest.fn(),
}));

jest.mock('expo-network', () => ({
    useNetworkState: jest.fn(() => ({
        isConnected: true,
        isInternetReachable: true,
        type: 'WIFI',
    })),
}));

jest.mock('expo-location', () => ({
    Accuracy: {
        Balanced: 3,
        High: 4,
    },
    hasServicesEnabledAsync: jest.fn(async () => true),
    requestForegroundPermissionsAsync: jest.fn(async () => ({
        status: 'granted',
        granted: true,
        canAskAgain: true,
    })),
    getCurrentPositionAsync: jest.fn(async () => ({
        coords: {
            latitude: 42.8746,
            longitude: 74.5698,
        },
    })),
    getLastKnownPositionAsync: jest.fn(async () => ({
        coords: {
            latitude: 42.8746,
            longitude: 74.5698,
        },
    })),
}), { virtual: true });

jest.mock('expo-linear-gradient', () => {
    const React = require('react');
    const { View } = require('react-native');
    return {
        LinearGradient: ({ children, ...props }) =>
            React.createElement(View, props, children),
    };
});

// Reanimated 4: a small hand-written stand-in (the package's own mock imports the native library).
// Animations jump straight to their target; `useReducedMotion` is a jest.fn tests can flip.
jest.mock('react-native-reanimated', () => {
    const React = require('react');
    const { View, Text, ScrollView, Image, FlatList, Pressable } = require('react-native');

    // A layout-animation builder: every modifier (.duration(), .delay(), .easing() ...) chains.
    const builder = (name) => {
        const target = { __layoutAnimation: name };
        const proxy = new Proxy(target, {
            get: (obj, prop) => (prop in obj ? obj[prop] : () => proxy),
        });
        return proxy;
    };
    const strip = ({ entering, exiting, layout, ...rest }) => rest;
    const animated = (Component) => {
        const Wrapped = React.forwardRef((props, ref) => React.createElement(Component, { ...strip(props), ref }));
        Wrapped.displayName = `Animated(${Component.displayName ?? Component.name ?? 'Component'})`;
        return Wrapped;
    };
    const identity = (value) => value;
    const Easing = {
        linear: identity,
        ease: identity,
        quad: identity,
        cubic: identity,
        bezier: () => identity,
        in: () => identity,
        out: () => identity,
        inOut: () => identity,
    };
    class Keyframe {
        constructor(definition) { this.definition = definition; }
        duration() { return this; }
        delay() { return this; }
        reduceMotion() { return this; }
        withCallback() { return this; }
    }
    const Animated = {
        View: animated(View),
        Text: animated(Text),
        ScrollView: animated(ScrollView),
        Image: animated(Image),
        FlatList: animated(FlatList),
        createAnimatedComponent: animated,
    };
    const layoutNames = [
        'FadeIn', 'FadeOut', 'FadeInDown', 'FadeInUp', 'FadeOutDown', 'FadeOutUp',
        'ZoomIn', 'ZoomOut', 'SlideInDown', 'SlideOutDown', 'LinearTransition', 'Layout',
    ];
    const layout = Object.fromEntries(layoutNames.map((name) => [name, builder(name)]));
    return {
        __esModule: true,
        default: Animated,
        ...Animated,
        ...layout,
        Keyframe,
        Easing,
        ReduceMotion: { System: 'system', Always: 'always', Never: 'never' },
        useReducedMotion: jest.fn(() => false),
        useSharedValue: (initial) => React.useRef({ value: initial }).current,
        useDerivedValue: (fn) => ({ value: fn() }),
        useAnimatedStyle: (fn) => fn(),
        useAnimatedProps: (fn) => fn(),
        withTiming: (toValue, _config, callback) => { callback?.(true); return toValue; },
        withSpring: (toValue, _config, callback) => { callback?.(true); return toValue; },
        withDelay: (_ms, animation) => animation,
        withSequence: (...animations) => animations[animations.length - 1],
        withRepeat: (animation) => animation,
        cancelAnimation: jest.fn(),
        runOnJS: (fn) => fn,
        runOnUI: (fn) => fn,
        interpolate: (value, input, output) => {
            if (value <= input[0]) return output[0];
            if (value >= input[input.length - 1]) return output[output.length - 1];
            return output[0] + ((value - input[0]) / (input[1] - input[0])) * (output[1] - output[0]);
        },
        Extrapolation: { CLAMP: 'clamp', EXTEND: 'extend', IDENTITY: 'identity' },
        cubicBezier: (x1, y1, x2, y2) => `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`,
        ReducedMotionConfig: () => null,
        // Pressable is re-exported so `createAnimatedComponent(Pressable)` users keep working.
        __Pressable: Pressable,
    };
});

jest.mock('react-native-worklets', () => ({
    scheduleOnRN: (fn, ...args) => fn(...args),
    scheduleOnUI: (fn, ...args) => fn(...args),
}));

jest.mock('expo-haptics', () => ({
    selectionAsync: jest.fn(async () => undefined),
    notificationAsync: jest.fn(async () => undefined),
    impactAsync: jest.fn(async () => undefined),
    NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' },
    ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' },
}));

// Native date/time picker: the Android dialog is imperative; tests drive `open` through
// DateTimePickerAndroid.open.mock.calls[n][0].onChange({ type: 'set' }, date).
jest.mock('@react-native-community/datetimepicker', () => {
    const React = require('react');
    const { View } = require('react-native');
    // fireEvent(getByTestId('native-date-time-picker'), 'change', { type: 'set' }, date) picks a value.
    const DateTimePicker = (props) => React.createElement(View, {
        testID: props.testID ?? 'native-date-time-picker',
        onChange: props.onChange,
        accessibilityValue: { text: props.value instanceof Date ? props.value.toISOString() : String(props.value) },
    });
    return {
        __esModule: true,
        default: DateTimePicker,
        DateTimePickerAndroid: { open: jest.fn(), dismiss: jest.fn() },
    };
});

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn(async () => ({ canceled: true, assets: null })) }));

jest.mock('expo-file-system', () => ({
    Paths: { cache: 'file:///cache' },
    // Nothing is kept between two starts.
    File: jest.fn(() => ({ exists: false, bytes: jest.fn(async () => new Uint8Array()), textSync: jest.fn(() => ''), write: jest.fn(), delete: jest.fn() })),
}));

jest.mock('expo-audio', () => ({
    IOSOutputFormat: { MPEG4AAC: 'aac ' },
    AudioQuality: { MEDIUM: 64 },
    requestRecordingPermissionsAsync: jest.fn(async () => ({ granted: true })),
    setAudioModeAsync: jest.fn(async () => undefined),
    useAudioRecorder: jest.fn(() => ({ uri: 'file:///voice.m4a', prepareToRecordAsync: jest.fn(async () => undefined), record: jest.fn(), stop: jest.fn(async () => undefined) })),
}));

jest.mock('expo-image-picker', () => ({
    requestMediaLibraryPermissionsAsync: jest.fn(async () => ({ granted: true, status: 'granted' })),
    launchImageLibraryAsync: jest.fn(async () => ({ canceled: true, assets: null })),
    MediaTypeOptions: { Images: 'Images' },
}));

jest.mock('react-native-webview', () => {
    const React = require('react');
    const { View } = require('react-native');

    const WebView = React.forwardRef((props, ref) => {
        React.useImperativeHandle(ref, () => ({
            reload: jest.fn(),
            stopLoading: jest.fn(),
        }));
        return React.createElement(View, props, props.children);
    });

    return {
        WebView,
    };
});

jest.mock('@expo/vector-icons', () => {
    const React = require('react');
    const { Text } = require('react-native');

    const Icon = ({ name = 'icon', ...props }) =>
        React.createElement(Text, props, String(name));

    return {
        Ionicons: Icon,
        MaterialIcons: Icon,
        MaterialCommunityIcons: Icon,
        FontAwesome: Icon,
        FontAwesome5: Icon,
        Entypo: Icon,
        AntDesign: Icon,
    };
});

// Mock Supabase client
jest.mock('./src/lib/supabase', () => ({
    supabase: {
        auth: {
            getSession: jest.fn(),
            getUser: jest.fn(),
            signInWithOtp: jest.fn(),
            signInWithOAuth: jest.fn(),
            signInWithPassword: jest.fn(),
            signUp: jest.fn(),
            updateUser: jest.fn(),
            signOut: jest.fn(),
            onAuthStateChange: jest.fn(() => ({
                data: { subscription: null },
                unsubscribe: jest.fn(),
            })),
        },
        from: jest.fn(() => ({
            select: jest.fn().mockReturnThis(),
            insert: jest.fn().mockReturnThis(),
            upsert: jest.fn().mockResolvedValue({
                data: null,
                error: null,
            }),
            update: jest.fn().mockReturnThis(),
            delete: jest.fn().mockReturnThis(),
            eq: jest.fn().mockReturnThis(),
            in: jest.fn().mockReturnThis(),
            gte: jest.fn().mockReturnThis(),
            order: jest.fn().mockReturnThis(),
            limit: jest.fn().mockResolvedValue({
                data: [],
                error: null,
            }),
            maybeSingle: jest.fn().mockResolvedValue({
                data: null,
                error: null,
            }),
            single: jest.fn(),
        })),
        rpc: jest.fn().mockResolvedValue({
            data: [],
            error: null,
        }),
    },
}));

// Mock React Navigation
jest.mock('@react-navigation/native', () => {
    return {
        NavigationContainer: ({ children }: { children: React.ReactNode }) => children,
        useNavigation: () => ({
            navigate: jest.fn(),
            goBack: jest.fn(),
            setOptions: jest.fn(),
        }),
        useRoute: () => ({
            params: {},
        }),
        useFocusEffect: jest.fn(),
    };
});

// Mock Toast Context
jest.mock('./src/contexts/ToastContext', () => ({
    useToast: () => ({
        showToast: jest.fn(),
    }),
    ToastProvider: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock('./src/contexts/ConfirmContext', () => ({
    useConfirm: () => ({
        confirm: jest.fn().mockResolvedValue(true),
    }),
    ConfirmProvider: ({ children }: { children: React.ReactNode }) => children,
}));

// Mock Booking Context
jest.mock('./src/contexts/BookingContext', () => ({
    BookingProvider: ({ children }: { children: React.ReactNode }) => children,
    useBooking: () => ({
        bookingData: {
            business: {
                id: 'test-business-id',
                name: 'Test Salon',
                slug: 'test-salon',
                rating_score: 4.8,
            },
            branches: [
                {
                    id: 'branch-1',
                    name: 'Main Branch',
                    rating_score: 4.7,
                },
            ],
            services: [
                {
                    id: 'service-1',
                    name_ru: 'Тестовая услуга',
                    duration_min: 60,
                    price_from: 1000,
                    price_to: 1500,
                    branch_id: 'branch-1',
                },
            ],
            staff: [
                {
                    id: 'staff-1',
                    full_name: 'Тестовый мастер',
                    branch_id: 'branch-1',
                    rating_score: 4.9,
                    avatar_url: null,
                },
            ],
            promotions: [],
            branchId: 'branch-1',
            serviceIds: ['service-1'],
            serviceId: 'service-1',
            staffId: 'staff-1',
            selectedDate: '2026-03-21',
            selectedSlot: {
                staff_id: 'staff-1',
                branch_id: 'branch-1',
                start_at: '2026-03-21T10:00:00.000Z',
                end_at: '2026-03-21T11:00:00.000Z',
            },
        },
        hydrateInitialData: jest.fn(),
        setBusiness: jest.fn(),
        setBranches: jest.fn(),
        setServices: jest.fn(),
        setStaff: jest.fn(),
        setPromotions: jest.fn(),
        setBranchId: jest.fn(),
        setServiceId: jest.fn(),
        toggleServiceId: jest.fn(),
        setStaffId: jest.fn(),
        setSelectedDate: jest.fn(),
        setSelectedSlot: jest.fn(),
        reset: jest.fn(),
    }),
}));

// Silence console warnings in tests
global.console = {
    ...console,
    warn: jest.fn(),
    error: jest.fn(),
};
