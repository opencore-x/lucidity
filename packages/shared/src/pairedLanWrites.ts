import { z } from 'zod';
import { HostWriteSendSchema } from './hostWriteControl.js';
import { PairedLanBindingSchema } from './pairedLanReads.js';

/** A sibling of the read path, so an agent that predates writes answers 404 rather than refusing. */
export const PAIRED_LAN_WRITE_PATH = '/v1/paired-writes';
export const PAIRED_LAN_WRITE_BYTES = 256 * 1024;

/** The binding only narrows the verified TLS session. It carries no authority. */
export const PairedLanWriteSchema = z.strictObject({
  kind: z.enum(['paired-lan-send', 'paired-lan-receipt']),
  binding: PairedLanBindingSchema,
  message: HostWriteSendSchema,
});
