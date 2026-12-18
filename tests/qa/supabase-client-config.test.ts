import { describe, expect, it } from 'vitest';
import { resolveSupabaseBrowserConfig } from '../../lib/supabase-client';

describe('Supabase browser configuration', () => {
  it('uses the current publishable key when present', () => {
    expect(resolveSupabaseBrowserConfig(
      'https://project.supabase.co',
      'sb_publishable_test',
      'legacy-anon-test',
    )).toEqual({
      url: 'https://project.supabase.co',
      key: 'sb_publishable_test',
    });
  });

  it('supports the legacy anon key during configuration migration', () => {
    expect(resolveSupabaseBrowserConfig(
      'https://project.supabase.co',
      undefined,
      'legacy-anon-test',
    )).toEqual({
      url: 'https://project.supabase.co',
      key: 'legacy-anon-test',
    });
  });

  it('reports missing values as null without exposing credentials', () => {
    expect(resolveSupabaseBrowserConfig(undefined, undefined, undefined)).toEqual({
      url: null,
      key: null,
    });
  });
});
