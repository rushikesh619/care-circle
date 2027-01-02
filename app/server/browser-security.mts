import type { HelmetOptions } from 'helmet';
import { browserKey } from './place-frame.mts';

// Only the configured private bucket's HTTPS endpoints may receive browser uploads.
export function browserSecurity(env: NodeJS.ProcessEnv): HelmetOptions {
  const connectSrc = ["'self'"];
  const bucket = env.VAULT_BUCKET,
    region = env.AWS_REGION;
  if (
    env.VAULT_ENABLED === 'true' &&
    bucket &&
    region &&
    /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(bucket) &&
    /^[a-z]{2}(?:-[a-z0-9]+)+-[0-9]+$/.test(region)
  ) {
    const suffix = region.startsWith('cn-') ? 'amazonaws.com.cn' : 'amazonaws.com';
    connectSrc.push(
      'https://' + bucket + '.s3.' + region + '.' + suffix,
      'https://s3.' + region + '.' + suffix,
    );
  }
  return {
    crossOriginEmbedderPolicy: { policy: 'require-corp' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
        // The place picker's map is a page of this server in a closed-off frame
        // (place-frame.mts); without a key for it no frame is allowed at all.
        frameSrc: [browserKey(env) ? "'self'" : "'none'"],
        formAction: ["'self'"],
        objectSrc: ["'none'"],
        scriptSrc: ["'self'"],
        scriptSrcAttr: ["'none'"],
        styleSrc: ["'self'"],
        fontSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        connectSrc,
      },
    },
  };
}
