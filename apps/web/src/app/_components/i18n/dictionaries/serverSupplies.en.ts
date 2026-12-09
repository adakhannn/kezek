import type { serverSuppliesRu } from './serverSupplies.ru';

// English server messages of supplies; see serverSupplies.ru.ts.
export const serverSuppliesEn: Record<keyof typeof serverSuppliesRu, string> = {
    'server.supplies.unavailable': 'Supplies are not available yet.',
    'server.supplies.invalid': 'Check the supplies details.',
    'server.supplies.forbidden': 'You have no access to the supplies of this branch.',
    'server.supplies.notFound': 'Item or shopping round not found. Refresh the page.',
    'server.supplies.duplicate': 'This item is already on the list. Tap «I need it too».',
    'server.supplies.limit': 'The list has too many items: {limit} at most.',
    'server.supplies.addDisabled': 'The manager has turned off adding items by staff.',
    'server.supplies.roundDone': 'This shopping round is already finished. Refresh the page.',
    'server.supplies.branchInactive': 'The branch is inactive: its supplies list is read-only.',
    'server.supplies.notPending': 'This item has already been marked. Refresh the page.',
    'server.supplies.datePast': 'This date has passed. Pick today or a later day.',
    'server.supplies.empty': 'There is nothing to buy on the list.',
    'server.supplies.notShopping': 'Shopping has not started yet.',
    'server.supplies.busy': 'The supplies list is being updated. Try again in a few seconds.',
    'server.supplies.failed': 'Could not save the supplies changes. Try again.',
};
