import React from 'react';
import { Text, View } from 'react-native';

import { AudienceEmptyState } from '../../components/AudienceControls';
import Button from '../../components/ui/Button';
import ChipGroup from '../../components/ui/ChipGroup';
import EmptyState from '../../components/ui/EmptyState';
import EnterView from '../../components/ui/EnterView';
import ErrorState from '../../components/ui/ErrorState';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import MotionPressable from '../../components/ui/MotionPressable';
import { reviewRatingA11yLabel } from '../../components/ui/RatingBadge';
import SalonCover from '../../components/ui/SalonCover';
import SalonLogo from '../../components/ui/SalonLogo';
import SalonRating from '../../components/ui/SalonRating';
import { SkeletonBlock } from '../../components/ui/Skeleton';
import { layout } from '../../constants/theme';
import { useAudience } from '../../contexts/AudienceContext';
import { translatePlural, useLanguage, type MobileI18nKey, type Translate } from '../../i18n';
import { shortAddress } from '../../utils/address';
import { formatNumber } from '../../utils/format';

import { namedCategories } from './homeDiscovery';
import { styles } from './homeScreenStyles';
import type { HomeBusiness, NearbyBranch, NearbyStatus } from './types';

type CategoriesSectionProps = {
  categories: string[];
  /** slug -> name; a slug without a name is shown as it is. */
  categoryLabels?: Record<string, string>;
  selectedCategory: string | null;
  onSelectCategory: (category: string | null) => void;
};

type BusinessListSectionProps = {
  businesses: HomeBusiness[];
  isLoading: boolean;
  isRefreshing: boolean;
  error: unknown;
  search: string;
  selectedCategory: string | null;
  onRetry: () => void;
  onClearFilters: () => void;
  onOpenBusiness: (slug: string, previewName?: string) => void;
  onBookBusiness?: (slug: string, previewName?: string) => void;
  categoryLabels?: Record<string, string>;
};

type BusinessCardProps = {
  business: HomeBusiness;
  /** The card opens the business page (C2). */
  onOpenBusiness: (slug: string, previewName?: string) => void;
  /** Its button goes straight to the booking flow; without it the button opens the page too. */
  onBookBusiness?: (slug: string, previewName?: string) => void;
  categoryLabels?: Record<string, string>;
};

type DiscoveryEntriesProps = {
  branches: NearbyBranch[];
  status: NearbyStatus;
  error: unknown;
  onRequestNearby: () => void;
  onOpenMap: () => void;
  onOpenTopMasters: () => void;
  onOpenBusiness: (slug: string, previewName?: string) => void;
};

/** "All" has no slug; the chip key must not collide with a real category. */
const ALL_CATEGORIES = '__all__';
/** At most two categories on a card (client design §4.1). */
const CARD_CATEGORIES = 2;

/** The category filter: one line of chips that scrolls sideways, without a section title. */
export function CategoriesSection({
  categories,
  categoryLabels = NO_LABELS,
  selectedCategory,
  onSelectCategory,
}: CategoriesSectionProps) {
  const { t } = useLanguage();

  if (categories.length === 0) {
    return null;
  }

  const options = [
    { key: ALL_CATEGORIES, label: t('booking.home.categoryAll') },
    ...namedCategories(categoryLabels, categories).map(({ slug, label }) => ({ key: slug, label })),
  ];

  return (
    <ChipGroup
      options={options}
      value={selectedCategory ?? ALL_CATEGORIES}
      onChange={(key) => onSelectCategory(key === ALL_CATEGORIES ? null : key)}
      accessibilityLabel={t('booking.home.categoryHint')}
      testID="home-categories"
    />
  );
}

/**
 * The secondary ways in, after the salon list (client design §4.1): «Рядом со мной» (asks for the
 * location on tap, then lists the nearest branches under it), «Салоны на карте», «Лучшие мастера».
 */
export function DiscoveryEntries({
  branches,
  status,
  error,
  onRequestNearby,
  onOpenMap,
  onOpenTopMasters,
  onOpenBusiness,
}: DiscoveryEntriesProps) {
  const { t } = useLanguage();
  const isBusy = status === 'locating' || status === 'loading';
  const hasError = status === 'denied' || status === 'unavailable' || status === 'error';
  const hasBranches = status === 'ready' && branches.length > 0;
  const statusLine = status === 'idle'
    ? null
    : status === 'ready' && branches.length === 0
      ? t('booking.home.nearbyEmpty')
      : status === 'ready'
        ? null
        : t(getNearbyStatusKey(status, error));

  return (
    <View style={styles.entries} testID="home-discovery-entries">
      <ListGroup inset>
        <ListRow
          icon="navigate-outline"
          title={t('discovery.home.nearMe')}
          subtitle={statusLine ?? undefined}
          subtitleNumberOfLines={3}
          onPress={isBusy ? undefined : onRequestNearby}
          disabled={isBusy}
          chevron={!isBusy}
          iconTone={hasError ? 'warning' : 'accent'}
          accessibilityHint={t('discovery.home.nearMeHint')}
          testID="home-nearby"
        />
        <ListRow
          icon="map-outline"
          title={t('discovery.home.map')}
          onPress={onOpenMap}
          accessibilityHint={t('booking.home.openMapHint')}
          testID="home-map"
        />
        <ListRow
          icon="trophy-outline"
          title={t('ratings.nav.top')}
          subtitle={t('ratings.top.entryHint')}
          onPress={onOpenTopMasters}
          testID="home-top-masters"
        />
      </ListGroup>

      {hasBranches ? (
        <ListGroup>
          {branches.map((branch) => (
            <NearbyBranchRow key={branch.id} branch={branch} onOpenBusiness={onOpenBusiness} />
          ))}
        </ListGroup>
      ) : null}
    </View>
  );
}

function NearbyBranchRow({
  branch,
  onOpenBusiness,
}: {
  branch: NearbyBranch;
  onOpenBusiness: (slug: string, previewName?: string) => void;
}) {
  const { t } = useLanguage();
  const canOpen = Boolean(branch.businessSlug);
  const openBranch = () => {
    if (branch.businessSlug) {
      onOpenBusiness(branch.businessSlug, branch.businessName);
    }
  };
  const address = shortAddress(branch.address);

  return (
    <MotionPressable
      onPress={openBranch}
      disabled={!canOpen}
      style={[styles.nearbyRow, !canOpen && styles.nearbyRowDisabled]}
      accessibilityRole="button"
      accessibilityLabel={[branch.businessName, branch.branchName, branch.address].filter(Boolean).join(', ')}
      accessibilityHint={t(canOpen ? 'booking.home.nearbyOpenHint' : 'booking.home.nearbyUnavailableHint')}
    >
      <View style={styles.nearbyRowMain}>
        <Text style={styles.nearbyRowName} numberOfLines={1}>{branch.businessName}</Text>
        <Text style={styles.nearbyRowMeta} numberOfLines={1}>
          {address ? `${branch.branchName} · ${address}` : branch.branchName}
        </Text>
      </View>
      <Text style={styles.nearbyDistance}>
        {t('booking.home.distanceKm', { distance: formatNumber(branch.distanceKm, t.locale, 1) })}
      </Text>
    </MotionPressable>
  );
}

function getNearbyStatusKey(status: NearbyStatus, error: unknown): MobileI18nKey {
  switch (status) {
    case 'locating':
      return 'booking.home.nearby.locating';
    case 'loading':
      return 'booking.home.nearby.loading';
    case 'denied':
      return 'booking.home.nearby.denied';
    case 'unavailable':
      return 'booking.home.nearby.unavailable';
    case 'error':
      return error instanceof Error && error.message
        ? 'booking.home.nearby.errorNetwork'
        : 'booking.home.nearby.error';
    case 'ready':
      return 'booking.home.nearby.ready';
    case 'idle':
    default:
      return 'booking.home.nearby.idle';
  }
}

/** Three placeholders in the exact shape of a salon card: logo square, two lines, a button. */
export function BusinessCardSkeleton() {
  return (
    <View style={styles.businessCard}>
      <View style={styles.businessTop}>
        <SkeletonBlock width={56} height={56} radius={14} />
        <View style={styles.businessMain}>
          <SkeletonBlock width="60%" height={16} />
          <SkeletonBlock width="40%" height={12} />
          <SkeletonBlock width="70%" height={12} />
        </View>
      </View>
      <SkeletonBlock width={120} height={36} radius={12} />
    </View>
  );
}

/** The list states: skeleton cards, a failure with retry, or an empty result with an action. */
export function BusinessListSection({
  businesses,
  isLoading,
  isRefreshing,
  error,
  search,
  selectedCategory,
  onRetry,
  onClearFilters,
  onOpenBusiness,
  onBookBusiness,
  categoryLabels,
}: BusinessListSectionProps) {
  const { t } = useLanguage();
  const { audience } = useAudience();

  if (isLoading && !isRefreshing) {
    return (
      <View
        style={{ gap: layout.itemGap }}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={t('booking.home.loadingData')}
        testID="home-salons-loading"
      >
        <BusinessCardSkeleton />
        <BusinessCardSkeleton />
        <BusinessCardSkeleton />
      </View>
    );
  }

  if (error && businesses.length === 0) {
    return (
      <ErrorState
        title={t('booking.home.loadErrorTitle')}
        message={t('booking.checkConnection')}
        retryLabel={t('booking.retry')}
        onRetry={onRetry}
      />
    );
  }

  if (businesses.length === 0) {
    const hasFilters = Boolean(search || selectedCategory);

    // Nothing for the chosen side (docs/AUDIENCE_SPLIT.md): offer the other side.
    if (audience && !hasFilters) {
      return <AudienceEmptyState audience={audience} />;
    }

    return (
      <EmptyState
        icon="search"
        title={t(hasFilters ? 'discovery.home.emptyFilteredTitle' : 'booking.home.emptyTitle')}
        message={t(hasFilters ? 'discovery.home.emptyFilteredMessage' : 'booking.home.emptyMessage')}
        action={
          hasFilters ? (
            <Button
              title={t('discovery.home.clearFilters')}
              onPress={onClearFilters}
              variant="outline"
              fullWidth
            />
          ) : undefined
        }
      />
    );
  }

  return (
    <View style={{ gap: layout.itemGap }}>
      {businesses.map((business, index) => (
        <BusinessCard
          key={business.id}
          index={index}
          business={business}
          onOpenBusiness={onOpenBusiness}
          onBookBusiness={onBookBusiness}
          categoryLabels={categoryLabels}
        />
      ))}
    </View>
  );
}

/**
 * One salon in the catalog (client design §4.1): logo or monogram, name, rating or «Новый салон»,
 * at most two categories, the short address, and «Записаться». The whole card opens the salon
 * page; the button is a shortcut to the booking flow. No phone on a card. The first six cards
 * `enter` on first load.
 */
export const BusinessCard = React.memo(function BusinessCard({
  business,
  index = 0,
  onOpenBusiness,
  onBookBusiness,
  categoryLabels = NO_LABELS,
}: BusinessCardProps & { index?: number }) {
  const { t } = useLanguage();
  const openBusiness = () => onOpenBusiness(business.slug, business.name);
  const bookBusiness = () => (onBookBusiness ?? onOpenBusiness)(business.slug, business.name);
  const businessAccessibilityLabel = buildBusinessAccessibilityLabel(business, t, categoryLabels);
  const categories = namedCategories(categoryLabels, business.categories ?? []).slice(0, CARD_CATEGORIES);
  const address = shortAddress(business.address);
  const promotions = business.promotions_count ?? 0;

  const card = (
    <MotionPressable
      onPress={openBusiness}
      accessibilityRole="button"
      accessibilityLabel={businessAccessibilityLabel}
      accessibilityHint={t('discovery.home.openBusinessHint')}
      style={styles.businessCard}
    >
      <SalonCover uri={business.cover_url} radius={12} testID={`home-cover-${business.id}`} />
      <View style={styles.businessTop}>
        <SalonLogo name={business.name} uri={business.logo_url} size={56} />
        <View style={styles.businessMain}>
          <Text style={styles.businessName} numberOfLines={2}>{business.name}</Text>
          <SalonRating
            review_avg={business.review_avg}
            review_count={business.review_count}
            newLabel={t('discovery.home.newSalon')}
          />
          {categories.length > 0 ? (
            <Text style={styles.businessMeta} numberOfLines={1}>
              {categories.map(({ label }) => label).join(' · ')}
            </Text>
          ) : null}
          {address ? <Text style={styles.businessMeta} numberOfLines={1}>{address}</Text> : null}
          {promotions > 0 ? (
            <Text style={styles.businessPromo} numberOfLines={1}>
              {translatePlural(t, 'discovery.home.promotions', promotions)}
            </Text>
          ) : null}
        </View>
      </View>

      <View style={styles.businessAction}>
        <Button
          title={t('booking.book')}
          onPress={bookBusiness}
          variant="outline"
          size="sm"
          accessibilityLabel={t('booking.home.bookAt', { name: business.name })}
          accessibilityHint={t('discovery.home.bookHint')}
        />
      </View>
    </MotionPressable>
  );

  return index < 6 ? <EnterView index={index}>{card}</EnterView> : card;
});

const NO_LABELS: Record<string, string> = {};

function buildBusinessAccessibilityLabel(
  business: HomeBusiness,
  t: Translate,
  categoryLabels: Record<string, string> = NO_LABELS,
): string {
  const parts = [business.name];

  const categories = namedCategories(categoryLabels, business.categories ?? []);
  if (categories.length > 0) {
    parts.push(t('booking.home.a11y.categories', {
      list: categories.map(({ label }) => label).join(', '),
    }));
  }

  if (business.address) {
    parts.push(t('booking.home.a11y.address', { address: business.address }));
  }

  if (business.promotions_count) {
    parts.push(translatePlural(t, 'discovery.home.promotions', business.promotions_count));
  }

  parts.push(reviewRatingA11yLabel(t, business));

  return parts.join('. ');
}
