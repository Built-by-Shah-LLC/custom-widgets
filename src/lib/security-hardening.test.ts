import { describe, expect, it } from 'vitest';
import { safeHttpUrl, safePattern } from './form-safety';
import { publicIp, validateWebhook, formWriteError } from './webhook-safety';
import { writableError, isUuid } from './write-validation';
import { configToDbRow, defaultWidgetConfig } from './widget-config';
import { beforeAfterToDbRow, defaultBeforeAfterConfig } from './before-after-config';
import { formToDbRow, defaultFormConfig } from './form-config';
import { isAdminUser } from './admin-user';
import type { User } from '@supabase/supabase-js';
describe('security boundaries', () => {
  it('allows editor serializers but rejects protected and unknown columns', () => {
    expect(writableError(configToDbRow(defaultWidgetConfig), 'widgets')).toBeNull();
    expect(writableError(beforeAfterToDbRow(defaultBeforeAfterConfig), 'before_after_widgets')).toBeNull();
    expect(writableError(formToDbRow(defaultFormConfig), 'form_widgets')).toBeNull();
    for (const key of ['cached_reviews','displayed_reviews','last_synced_at','id','widget_type','unexpected']) expect(writableError({[key]: 'x'}, 'widgets')).toBeTruthy();
    expect(isUuid('bad-id')).toBe(false);
  });
  it('rejects script URLs and unsafe regexes', async () => {
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull();
    expect(safeHttpUrl('https://example.com')).toBe('https://example.com/');
    for (const pattern of ['(a+)+$', '(a|aa)+$', 'a+'.repeat(110), 'a*a*']) expect(safePattern(pattern)).toBe(false);
    expect(safePattern('^[a-z]+$')).toBe(true);
    expect(await formWriteError({success_redirect_url:'javascript:alert(1)'})).toBeTruthy();
  });
  it('rejects private, metadata, mapped and reserved addresses', async () => {
    for (const ip of ['127.0.0.1','10.0.0.1','169.254.169.254','172.16.1.1','192.168.1.1','100.64.0.1','::1','::ffff:127.0.0.1','fc00::1','fe80::1','2001:db8::1']) expect(publicIp(ip), ip).toBe(false);
    expect(publicIp('8.8.8.8')).toBe(true);
    for (const url of ['http://example.com','https://127.0.0.1','https://2130706433','https://[::1]']) await expect(validateWebhook(url)).rejects.toThrow();
  });
  it('uses only administrator-controlled metadata for authorization', () => {
    expect(isAdminUser(null)).toBe(false);
    expect(isAdminUser({app_metadata:{},user_metadata:{role:'admin'}} as unknown as User)).toBe(false);
    expect(isAdminUser({app_metadata:{role:'admin'}} as unknown as User)).toBe(true);
  });
});
