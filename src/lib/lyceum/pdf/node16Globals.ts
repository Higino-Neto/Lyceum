import { createRequire } from "node:module";
import { ReadableStream } from "node:stream/web";
import { MessageChannel, receiveMessageOnPort, type TransferListItem } from "node:worker_threads";

/**
 * Windows Legacy runs on Node.js 16, without globals that PDF.js takes for
 * granted. Newer runtimes have them all, and nothing is replaced there.
 */
export function provideNode16Globals(): void {
  const provide = (name: string, value: unknown) => {
    if (!(name in globalThis)) Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };
  provide("ReadableStream", ReadableStream);
  provide("structuredClone", cloneThroughPort);
  // How PDF.js reaches the canvas and the file system.
  if (!("getBuiltinModule" in process)) Object.assign(process, { getBuiltinModule: createRequire(import.meta.url) });
  if (!("DOMException" in globalThis)) provide("DOMException", nativeDomException());
}

/** The structured clone that messages between threads get, taken at once. */
export function cloneThroughPort<T>(value: T, options?: { transfer?: TransferListItem[] }): T {
  const { port1, port2 } = new MessageChannel();
  try {
    port1.postMessage(value, options?.transfer ?? []);
    return (receiveMessageOnPort(port2) as { message: T }).message;
  } finally {
    port1.close();
  }
}

/** Node.js 16 has the class but does not export it: an error it throws gives it away. */
function nativeDomException(): unknown {
  const { port1 } = new MessageChannel();
  const buffer = new ArrayBuffer(1);
  try {
    port1.postMessage(buffer, [buffer, buffer]);
  } catch (error) {
    return (error as Error).constructor;
  } finally {
    port1.close();
  }
  return undefined;
}
