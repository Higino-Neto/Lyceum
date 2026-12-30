import { deleteBook, deleteReadingEntry, getBookReadings } from "../../api/database";

const AT_ONCE = 6;

/** Takes a book out of the reading log with everything logged about it. The book stays while an entry could not be deleted. */
export async function deleteLoggedBook(bookId: string): Promise<void> {
  const ids = (await getBookReadings(bookId)).map(({ id }) => id);
  for (let from = 0; from < ids.length; from += AT_ONCE) {
    await Promise.all(ids.slice(from, from + AT_ONCE).map(deleteReadingEntry));
  }
  await deleteBook(bookId);
}
