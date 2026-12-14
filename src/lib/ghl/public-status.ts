// Client-safe types only. Never import the token store into a client component.
export interface GhlStatus {
  state: 'not_configured' | 'not_connected' | 'connected' | 'refreshing' | 'reconnect_required' | 'revoked' | 'unavailable';
  companyId?: string;
  connectedAt?: string;
  lastSyncedAt?: string | null;
  needsSync?: boolean;
  locations: { id: string; name: string; status: 'installed' | 'pending' | 'uninstalled' }[];
}

export const GHL_MESSAGES: Record<string, string> = {
  connected: 'GoHighLevel is connected. Refresh accounts to load your authorized body shops.',
  access_denied: 'Connection was cancelled. You can try again when ready.',
  invalid_state: 'This connection attempt expired or was already used. Please start again.',
  agency_required: 'Use a GHL agency administrator account and enable agency bulk installation.',
  agency_mismatch: 'This platform is already linked to a different agency or app. Contact your administrator.',
  missing_scopes: 'The GHL app is missing required permissions. Update its scopes and reconnect.',
  connection_busy: 'The connection is updating. Please try again shortly.',
  reconnect_required: 'Please reconnect GoHighLevel to restore access.',
  not_configured: 'GoHighLevel setup is not ready yet. Contact your platform administrator.',
  storage_unavailable: 'Connection storage is unavailable. Contact your platform administrator.',
  failed: 'Unable to complete the GHL request. Please try again.',
  invalid_contact_configuration: 'Check the contact mapping and submission custom field in the selected GHL sub-account.',
};
