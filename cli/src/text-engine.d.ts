// The text engine (engine/README.md) comes without types. These are the parts used here.
declare module "@/public/pdf-text/pulp_pdf.js" {
  export default function init(from: { module_or_path: ArrayBuffer }): Promise<unknown>;
  export function add_face(file: string, packed: Uint8Array): boolean;
  export function page_lines(bytes: Uint8Array, page: number): string;
  export function edit_lines(bytes: Uint8Array, edits: string): { readonly report: string; take(): Uint8Array };
}
