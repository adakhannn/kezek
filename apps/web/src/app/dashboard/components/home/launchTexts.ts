import type { LaunchStep } from '@/lib/launchChecklist';

type Translate = (key: string, fallback?: string) => string;

/** A launch step in words: its name, what is left to do there and the button that opens the place. */
export function launchStepText({ key, target, missing }: LaunchStep, t: Translate): { title: string; hint: string; action: string } {
    const text = (part: string) => t(`dashboard.launch.step.${key}.${part}`);
    if (key === 'branch') {
        // A branch without hours is there already: only the hours are missing.
        return target.screen === 'branchHours'
            ? { title: text('title'), hint: text('noHours').replace('{name}', target.name ?? ''), action: text('hoursAction') }
            : { title: text('title'), hint: text('noBranch'), action: text('action') };
    }
    return { title: text('title'), hint: text('todo').replace('{count}', String(missing)), action: text('action') };
}
