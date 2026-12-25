import pkg from '../../package.json' with { type: 'json' }

// Direct service requests identify the manager that built them.
export const MANAGER_USER_AGENT = `kiroaccout/${pkg.version}`
