import LaunchClient from './LaunchClient';

export const dynamic = 'force-dynamic';

/** «Запуск»: the default platform analytics tab. The admin layout and the API check the super admin. */
export default function AdminLaunchPage() {
    return <LaunchClient />;
}
