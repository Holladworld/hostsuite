import { describe, expect, it } from 'vitest';
import { domainCandidates } from '../../app/api/domains/search/route';

describe('domain search candidates', () => {
  const tlds = ['.com.ng', '.com', '.ng'];

  it('checks only the exact extension when a full domain is entered', () => {
    expect(domainCandidates('busstu.ng', tlds)).toEqual(['busstu.ng', 'busstu.com.ng', 'busstu.com']);
    expect(domainCandidates('busstu.com.ng', tlds)).toEqual(['busstu.com.ng', 'busstu.com', 'busstu.ng']);
  });

  it('checks the supported catalogue extensions for a bare name', () => {
    expect(domainCandidates('busstu', tlds)).toEqual(['busstu.com.ng', 'busstu.com', 'busstu.ng']);
  });

  it('rejects a full domain with an unsupported extension', () => {
    expect(domainCandidates('busstu.net', tlds)).toBeNull();
  });
});
