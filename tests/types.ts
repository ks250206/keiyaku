import { listBookings, createBooking, type NewBooking } from "../examples/booking/client.ts";

async function book(base: string, room: string, input: NewBooking): Promise<number | string> {
  const list = await listBookings(base, { room });
  if (!list.ok) return list.error.code;
  const ids: number[] = list.data.map(row => row.id);
  const result = await createBooking(base, { room }, input);
  if (result.status === 201) {
    // @ts-expect-error A success response has no validation problem.
    result.error;
    return ids.includes(result.data.id) ? "duplicate" : result.data.id;
  }
  // @ts-expect-error A validation error has no booking.
  result.data;
  return result.error.path;
}

const input: NewBooking = { title: "朝会", kind: "meeting", tags: [], note: null };
// @ts-expect-error Only enum members are accepted.
book("", "", { ...input, kind: "other" });
// @ts-expect-error note accepts null but cannot be omitted.
book("", "", { title: "朝会", kind: "meeting", tags: [] });
