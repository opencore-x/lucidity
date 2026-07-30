import { z } from 'zod';
import { CONNECTION_STATUS_VALUES } from '../constants.js';
import { HandleSchema } from './user.js';

// A connection between two users. The row is directional — requester asked,
// addressee answered — but once 'accepted' the capability it grants is symmetric:
// either side may open a conversation with the other. Keep that distinction in mind
// when reading queries, which is why almost every lookup has to check BOTH columns.
//
// There is no 'declined' status: declining deletes the row. That keeps a refusal from
// becoming a permanent record either party can read, and lets the requester ask again
// later without needing a state transition out of a dead end.
export const ConnectionSchema = z.object({
  id: z.uuidv7(),
  requesterId: z.uuidv7(),
  addresseeId: z.uuidv7(),
  status: z.enum(CONNECTION_STATUS_VALUES),
  createdAt: z.coerce.date(),
});

// Sending a request: by @handle, because the whole point of handles is that you can
// reach someone without knowing their email or their internal id.
export const CreateConnectionSchema = z.object({ handle: HandleSchema });

// A connection as a client renders it: the *other* person's identity plus which way
// the request is pointing. `direction` is resolved server-side relative to the caller
// — 'outgoing' means the caller asked, 'incoming' means they were asked — so the
// client never has to compare ids to decide whether to show "Accept" or "Pending".
// That comparison is exactly the kind of thing two clients would get inconsistently
// right, so the server does it once.
export const ConnectionWithUserSchema = z.object({
  id: z.uuidv7(),
  status: z.enum(CONNECTION_STATUS_VALUES),
  direction: z.enum(['incoming', 'outgoing']),
  createdAt: z.coerce.date(),
  user: z.object({
    id: z.uuidv7(),
    handle: z.string(),
    name: z.string(),
    avatarUrl: z.string().nullable(),
  }),
});
