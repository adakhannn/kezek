import React from 'react';
import { Text, View } from 'react-native';

import { AudienceEmptyState } from '../../components/AudienceControls';
import Button from '../../components/ui/Button';
import EmptyState from '../../components/ui/EmptyState';
import ErrorState from '../../components/ui/ErrorState';
import ListRow, { ListGroup } from '../../components/ui/ListRow';
import MotionPressable from '../../components/ui/MotionPressable';
import { space } from '../../constants/theme';
import { useAudience } from '../../contexts/AudienceContext';
import { useLanguage, type MobileI18nKey } from '../../i18n';
import { shortAddress } from '../../utils/address';
import { formatNumber } from '../../utils/format';

import { SalonRowSkeleton } from './SalonSections';
import { styles } from './homeScreenStyles';
import type { NearbyBranch, NearbyStatus } from './types';

type DiscoveryEntriesProps = {
  branches: NearbyBranch[];
  status: NearbyStatus;
  error: unknown;
  onRequestNearby: () => void;
  /** Absent while the master top is closed (audit P2): the «Лучшие мастера» row is hidden. */
  onOpenTopMasters?: () => void;
  onOpenBusiness: (slug: string, previewName?: string) => void;
};

/**
 * The secondary ways in, after the salon lists (direction C §5.1): «Рядом со мной» (asks for the
 * location on tap, then lists the nearest branches under it) and «Лучшие мастера». The map is in the
 * search dock.
 */
export function DiscoveryEntries({
  branches,
  status,
  error,
  onRequestNearby,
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
          iconTone={hasError ? 'warning' : 'neutral'}
          accessibilityHint={t('discovery.home.nearMeHint')}
          testID="home-nearby"
        />
        {onOpenTopMasters ? (
          <ListRow
            icon="trophy-outline"
            iconTone="neutral"
            title={t('ratings.nav.top')}
            subtitle={t('ratings.top.entryHint')}
            onPress={onOpenTopMasters}
            testID="home-top-masters"
          />
        ) : null}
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


/**
 * The salon list when it has no rows (direction C §5.1, §5.13): four row skeletons while loading, the
 * catalogue error with «Повторить», or an empty result with one next action — «Показать все салоны»
 * for a tile, «Сбросить» for a search, the other side for an audience with no salons.
 */
export function SalonListState({ isLoading, error, search, specialty, onRetry, onClearSearch, onClearSpecialty }: {
  isLoading: boolean;
  error: unknown;
  search: string;
  specialty: string | null;
  onRetry: () => void;
  onClearSearch: () => void;
  onClearSpecialty: () => void;
}) {
  const { t } = useLanguage();
  const { audience } = useAudience();

  if (isLoading) {
    return (
      <View
        style={{ gap: space.sm }}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={t('booking.home.loadingData')}
        testID="home-salons-loading"
      >
        {[0, 1, 2, 3].map((index) => <SalonRowSkeleton key={index} />)}
      </View>
    );
  }

  if (error) {
    return (
      <ErrorState
        title={t('booking.home.loadErrorTitle')}
        message={t('booking.checkConnection')}
        retryLabel={t('booking.retry')}
        onRetry={onRetry}
      />
    );
  }

  if (search) {
    return (
      <EmptyState
        icon="search"
        title={t('discovery.home.emptyFilteredTitle')}
        message={t('discovery.home.searchEmptyMessage')}
        action={<Button title={t('discovery.home.reset')} onPress={onClearSearch} variant="outline" fullWidth />}
      />
    );
  }

  if (specialty) {
    return (
      <EmptyState
        icon="search"
        title={t('discovery.home.emptySpecialtyTitle')}
        action={<Button title={t('discovery.home.showAllSalons')} onPress={onClearSpecialty} variant="outline" fullWidth />}
      />
    );
  }

  // Nothing for the chosen side (docs/AUDIENCE_SPLIT.md): offer the other side.
  if (audience) return <AudienceEmptyState audience={audience} />;

  return <EmptyState icon="search" title={t('booking.home.emptyTitle')} message={t('booking.home.emptyMessage')} />;
}
