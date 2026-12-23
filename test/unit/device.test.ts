import { describe, it, expect } from 'vitest';
import { adviceFor, isOsAtLeast, GRAPHICS_FRAME_RATE } from '../../src/device';

describe('isOsAtLeast', () => {
  it.each([
    ['12.0.0', '12.0', true],
    ['15.10.4', '15.2', true],
    ['15.1.9', '15.2', false],
    ['9.4.0', '12.0', false],
    ['16', '15.2', true],
    ['unknown', '12.0', undefined],
    [undefined, '12.0', undefined],
  ])('%s against %s is %s', (osVersion, minOs, expected) => {
    expect(isOsAtLeast(osVersion, minOs)).toBe(expected);
  });
});

describe('adviceFor', () => {
  it('puts "Control by mobile apps" first, since it blocks everything else', () => {
    expect(adviceFor({ ecpMode: 'limited', developerMode: false })).toMatch(/is limited\. Enable Settings > System/);
  });

  it('explains developer mode being off', () => {
    expect(adviceFor({ ecpMode: 'enabled', developerMode: false })).toMatch(/Developer mode is off/);
  });

  it('explains an OS that is too old', () => {
    const status = { ecpMode: 'permissive', developerMode: true, osVersion: '11.5.0' };
    expect(adviceFor(status, GRAPHICS_FRAME_RATE)).toBe('Graphics frame rate needs Roku OS 12.0+, and this device has 11.5.0');
    expect(adviceFor(status)).toBeUndefined();
  });

  it('says nothing when the settings look fine or are unknown', () => {
    expect(adviceFor({ ecpMode: 'enabled', developerMode: true, osVersion: '15.3.4' }, GRAPHICS_FRAME_RATE)).toBeUndefined();
    expect(adviceFor({}, GRAPHICS_FRAME_RATE)).toBeUndefined();
  });
});
