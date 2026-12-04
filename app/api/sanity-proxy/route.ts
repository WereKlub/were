import { NextRequest, NextResponse } from "next/server";
import { client } from "@/lib/sanity/client";

export const runtime = "nodejs";

const EVENT_STOCK_QUERY = `*[_type == "event" && _id == $id][0]{
  "tickets": ticketTypes[]{_key, name, price, stock, active, salesStart, salesEnd},
  "bundles": bundles[]{_key, name, price, stock, active, salesStart, salesEnd, ticketsIncluded}
}`;

/** Read-only stock lookup for admin insights. Does not run caller-supplied GROQ. */
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const eventId =
      typeof body?.eventId === "string"
        ? body.eventId
        : typeof body?.params?.id === "string"
          ? body.params.id
          : null;

    if (!eventId) {
      return NextResponse.json(
        { error: "Body must include { eventId: string }" },
        { status: 400 },
      );
    }

    const result = await client.fetch(
      EVENT_STOCK_QUERY,
      { id: eventId },
      { next: { revalidate: 60, tags: ["events"] } },
    );
    return NextResponse.json({ result });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to fetch from Sanity";
    console.error("Sanity proxy error:", error);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
