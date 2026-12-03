// Posts one change and reports what the server said.
export async function send(url: string, body: unknown): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => null);
    return { ok: res.ok && !!data?.success, message: data?.message ?? "Could not save. Please try again." };
  } catch {
    return { ok: false, message: "Something went wrong. Please try again." };
  }
}
