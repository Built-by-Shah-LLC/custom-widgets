/** Only routes whose handlers independently enforce requireAdmin belong here. */
const guardedRoutes: Array<[RegExp, readonly string[]]> = [
  [/^\/api\/v1\/widget-lists$/, ['GET']],
  [/^\/api\/v1\/(widgets|before-after-widgets|form-widgets)$/, ['POST']],
  [/^\/api\/v1\/(widgets|before-after-widgets)\/[^/]+$/, ['PATCH', 'DELETE']],
  [/^\/api\/v1\/form-widgets\/[^/]+$/, ['GET', 'PATCH', 'DELETE']],
  [/^\/api\/v1\/allowed-domains$/, ['GET', 'POST']],
  [/^\/api\/v1\/allowed-domains\/[^/]+$/, ['PATCH', 'DELETE']],
  [/^\/api\/v1\/businesses$/, ['POST']],
  [/^\/api\/v1\/businesses\/search$/, ['GET']],
  [/^\/api\/v1\/businesses\/[^/]+\/refresh-status$/, ['GET']],
  [/^\/api\/v1\/reviews\/[^/]+$/, ['GET']],
  [/^\/api\/v1\/(sync|uploads|review-images\/migrate)$/, ['POST']],
  [/^\/api\/v1\/review-refreshes$/, ['GET', 'POST']],
  [/^\/api\/v1\/review-refreshes\/[^/]+$/, ['GET']],
  [/^\/api\/integrations\/ghl\/(connect|sync)$/, ['POST']],
  [/^\/api\/integrations\/ghl\/(callback|status)$/, ['GET']],
  [/^\/api\/form-delivery\/settings$/, ['GET', 'PATCH']],
  [/^\/api\/form-delivery\/submissions$/, ['GET', 'POST']],
];

export function hasRouteAdminGuard(pathname: string, method: string): boolean {
  const normalized = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  return guardedRoutes.some(([path, methods]) => path.test(pathname) && methods.includes(normalized));
}
