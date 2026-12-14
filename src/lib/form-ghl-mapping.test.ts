import { expect, it } from 'vitest';
import { defaultFormConfig, formFromDbRow, formToDbRow } from './form-config';
import { contactAnswers, mappingError } from './form-ghl-mapping';
const config = { ...defaultFormConfig, ghlFieldMapping: { email: 'email' }, steps: [{ id: 's', heading: 'Contact', fields: [{ id: 'email', type: 'email' as const, label: 'Email', required: true }] }] };
it('requires an unconditional email or phone identity with matching type', () => {
  expect(mappingError(config)).toBeNull();
  expect(mappingError({ ...config, ghlFieldMapping: {} })).toContain('required');
  expect(mappingError({ ...config, ghlFieldMapping: { phone: 'email' } })).toContain('phone field');
  expect(mappingError({ ...config, steps: [{ ...config.steps[0], visibilityRule: { field: 'other', operator: 'equals', value: 'yes' } }] })).toContain('required');
});
it('only maps allowlisted contact fields, omitting empty and non-string answers', () => {
  expect(contactAnswers({ email:'email',name:'name',phone:'phone' }, { email:' test@example.invalid ',name:['Not a scalar'],phone:'',locationId:'wrong' }))
    .toEqual({email:'test@example.invalid'});
});
it('keeps business routing private through public mapper round trips', () => {
  const publicConfig = formFromDbRow({ steps: config.steps });
  const write = formToDbRow(publicConfig);
  expect(write).not.toHaveProperty('business_id'); expect(write).not.toHaveProperty('ghl_field_mapping'); expect(write).not.toHaveProperty('published');
  expect(formToDbRow(formFromDbRow({ business_id:'business',published:true,ghl_field_mapping:{email:'email'} })))
    .toMatchObject({business_id:'business',published:true,ghl_field_mapping:{email:'email'}});
});
