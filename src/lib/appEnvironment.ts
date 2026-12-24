// Which edition this build is. Set at build time (EXPO_PUBLIC_APP_ENV is inlined by Expo), so it
// cannot be changed on a running phone. Unset means production behaviour: nothing is shown.
export const APP_ENV = process.env.EXPO_PUBLIC_APP_ENV ?? "production";
export const IS_DEVELOPER_EDITION = APP_ENV === "development";
