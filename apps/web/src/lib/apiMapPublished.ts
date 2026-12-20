/** The API map (Swagger) is for development and previews; production does not publish it (audit A18). */
export function isApiMapPublished(env: NodeJS.ProcessEnv = process.env): boolean {
    return env.VERCEL_ENV !== 'production';
}
