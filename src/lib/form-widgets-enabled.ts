/** Public Form widgets remain disabled until their release is approved. */
export function formWidgetsEnabled(): boolean {
  return process.env.FORM_WIDGETS_ENABLED === 'true';
}
