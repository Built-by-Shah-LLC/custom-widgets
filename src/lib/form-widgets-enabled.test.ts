import { afterEach, describe, expect, it } from 'vitest';
import { formWidgetsEnabled } from './form-widgets-enabled';

const original = process.env.FORM_WIDGETS_ENABLED;
afterEach(() => {
  if (original === undefined) delete process.env.FORM_WIDGETS_ENABLED;
  else process.env.FORM_WIDGETS_ENABLED = original;
});

describe('formWidgetsEnabled', () => {
  it('fails closed unless explicitly set to true', () => {
    delete process.env.FORM_WIDGETS_ENABLED;
    expect(formWidgetsEnabled()).toBe(false);
    process.env.FORM_WIDGETS_ENABLED = 'false';
    expect(formWidgetsEnabled()).toBe(false);
    process.env.FORM_WIDGETS_ENABLED = 'true';
    expect(formWidgetsEnabled()).toBe(true);
  });
});
