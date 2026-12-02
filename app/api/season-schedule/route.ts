import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type EspnEvent = {
  id?: string;
  date?: string;
  week?: { number?: number };
  competitions?: Array<{
    competitors?: Array<{
      homeAway?: "home" | "away";
      winner?: boolean;
      score?: string | number;
      team?: {
        abbreviation?: string;
        displayName?: string;
        name?: string;
      };
    }>;
    status?: {
      displayClock?: string;
      period?: number;
      type?: {
        name?: string;
        state?: string;
        description?: string;
        shortDetail?: string;
      };
    };
  }>;
};

type ApiMatchup = {
  eventId: string | null;
  awayTeam: string | null;
  homeTeam: string | null;
  awayAbbr: string | null;
  homeAbbr: string | null;
  awayScore: number | null;
  homeScore: number | null;
  clock: string | null;
  period: number | null;
  detailedStatus: string | null;
  status: string | null;
  date: string | null;
  week: number;
};

type WeekSchedule = {
  week: number;
  matchups: ApiMatchup[];
};

const REGULAR_SEASON_WEEKS = 18;

// Cache the complete season briefly in this server process. The schedule
// is still refreshed periodically so ESPN kickoff-time changes are picked up.
const CACHE_TTL = 30 * 60 * 1000;

const cache = new Map<
  number,
  { timestamp: number; weeks: WeekSchedule[] }
>();

function normalizeAbbr(value?: string | null): string | null {
  if (!value) return null;
  const upper = value.toUpperCase();
  const aliases: Record<string, string> = {
    WSH: "WAS",
    OAK: "LV",
    SD: "LAC",
  };
  return aliases[upper] ?? upper;
}

function parseEvent(event: EspnEvent, requestedWeek: number): ApiMatchup | null {
  const competition = event.competitions?.[0];
  const competitors = competition?.competitors ?? [];

  const home = competitors.find((team) => team.homeAway === "home");
  const away = competitors.find((team) => team.homeAway === "away");

  if (!home || !away) return null;

  const scoreOrNull = (value: string | number | undefined) => {
    if (value === undefined || value === null || value === "") return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  };

  const statusType = competition?.status?.type;

  return {
    eventId: event.id ?? null,
    awayTeam: away.team?.displayName ?? away.team?.name ?? null,
    homeTeam: home.team?.displayName ?? home.team?.name ?? null,
    awayAbbr: normalizeAbbr(away.team?.abbreviation),
    homeAbbr: normalizeAbbr(home.team?.abbreviation),
    awayScore: scoreOrNull(away.score),
    homeScore: scoreOrNull(home.score),
    clock: competition?.status?.displayClock ?? null,
    period: competition?.status?.period ?? null,
    detailedStatus: statusType?.state ?? null,
    status:
      statusType?.shortDetail ??
      statusType?.description ??
      statusType?.name ??
      null,
    date: event.date ?? null,
    week: event.week?.number ?? requestedWeek,
  };
}

async function fetchWeek(season: number, week: number): Promise<WeekSchedule> {
  const url = new URL(
    "https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard"
  );

  // ESPN's scoreboard endpoint accepts a season/year and regular-season week.
  url.searchParams.set("dates", String(season));
  url.searchParams.set("seasontype", "2");
  url.searchParams.set("week", String(week));
  url.searchParams.set("limit", "100");

  const response = await fetch(url.toString(), {
    headers: { Accept: "application/json" },
    // Let Next.js keep a shared cached copy for 30 minutes in production.
    next: { revalidate: 1800 },
  });

  if (!response.ok) {
    throw new Error(
      `ESPN Week ${week} request failed (${response.status} ${response.statusText})`
    );
  }

  const json = await response.json();
  const events: EspnEvent[] = Array.isArray(json?.events) ? json.events : [];

  const matchups = events
    .map((event) => parseEvent(event, week))
    .filter((game): game is ApiMatchup => Boolean(game))
    .sort((a, b) => {
      const timeA = a.date ? new Date(a.date).getTime() : 0;
      const timeB = b.date ? new Date(b.date).getTime() : 0;
      return timeA - timeB;
    });

  return { week, matchups };
}

function defaultSeasonYear() {
  const now = new Date();
  // January and February games belong to the previous NFL season.
  return now.getMonth() <= 1 ? now.getFullYear() - 1 : now.getFullYear();
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const requestedSeason = Number(searchParams.get("season"));
  const season =
    Number.isInteger(requestedSeason) &&
    requestedSeason >= 2000 &&
    requestedSeason <= 2100
      ? requestedSeason
      : defaultSeasonYear();

  const cached = cache.get(season);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL) {
    return NextResponse.json({
      season,
      weeks: cached.weeks,
      totalGames: cached.weeks.reduce((sum, item) => sum + item.matchups.length, 0),
      fetchedAt: cached.timestamp,
      source: "cache",
    });
  }

  try {
    // Fetch each regular-season week separately. This is more dependable than
    // relying on the current-week scoreboard to expose future games.
    const weeks = await Promise.all(
      Array.from({ length: REGULAR_SEASON_WEEKS }, (_, index) =>
        fetchWeek(season, index + 1)
      )
    );

    const totalGames = weeks.reduce(
      (sum, item) => sum + item.matchups.length,
      0
    );

    // Do not cache an incomplete/empty season response.
    if (totalGames === 0) {
      throw new Error(
        `ESPN returned no regular-season games for ${season}. Confirm that this season's schedule has been published.`
      );
    }

    const timestamp = Date.now();
    cache.set(season, { timestamp, weeks });

    return NextResponse.json({
      season,
      weeks,
      totalGames,
      fetchedAt: timestamp,
      source: "espn-full-season",
    });
  } catch (error) {
    console.error("Full NFL season schedule error:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to retrieve the full NFL season schedule.",
        season,
      },
      { status: 502 }
    );
  }
}
