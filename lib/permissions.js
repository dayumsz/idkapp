// Discord-style role permission bitmask. Keep in sync with migration_discord.sql.
export const PERMS = {
  ADMINISTRATOR: 1,
  MANAGE_SERVER: 2,
  MANAGE_ROLES: 4,
  MANAGE_CHANNELS: 8,
  KICK_MEMBERS: 16,
  MANAGE_WEBHOOKS: 32,
  MANAGE_MESSAGES: 64
}

export const PERM_LIST = [
  { bit: PERMS.ADMINISTRATOR, name: 'Administrator', hint: 'All permissions at once. Bypasses every other check below.' },
  { bit: PERMS.MANAGE_SERVER, name: 'Manage Server', hint: 'Rename the server, change its icon, regenerate the invite, delete the server.' },
  { bit: PERMS.MANAGE_CHANNELS, name: 'Manage Channels', hint: 'Create, rename, delete and reorganize channels and categories.' },
  { bit: PERMS.MANAGE_ROLES, name: 'Manage Roles', hint: 'Create, edit and delete roles, and assign them to members.' },
  { bit: PERMS.KICK_MEMBERS, name: 'Kick Members', hint: 'Remove a member from the server.' },
  { bit: PERMS.MANAGE_WEBHOOKS, name: 'Manage Webhooks', hint: 'Create and delete webhooks for text channels.' }
]

// true if `bits` (a role's or member's combined permission bitmask) grants `flag`
export const can = (bits, flag) => !!(bits & PERMS.ADMINISTRATOR) || !!(bits & flag)

// combined bitmask of everything a member holds in a server
export function memberBits({ isOwner, roles, roleIds }) {
  if (isOwner) return PERMS.ADMINISTRATOR
  return (roles || [])
    .filter(r => r.is_default || (roleIds || []).includes(r.id))
    .reduce((acc, r) => acc | (r.permissions || 0), 0)
}

// Discord's default role color palette
export const ROLE_COLORS = ['#99aab5', '#e74c3c', '#e67e22', '#f1c40f', '#2ecc71', '#1abc9c', '#3498db', '#9b59b6', '#e91e63', '#607d8b']

// highest-position colored (non-default, non-grey) role a member holds, for name/avatar ring color
export function topRole(roles, roleIds) {
  const mine = (roles || []).filter(r => !r.is_default && (roleIds || []).includes(r.id) && r.color && r.color !== ROLE_COLORS[0])
  if (!mine.length) return null
  return mine.reduce((a, b) => (b.position > a.position ? b : a))
}
