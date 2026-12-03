"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toBlob } from "html-to-image";
import Link from "next/link";
import styles from "./pickem-sheet.module.css";


type ApiMatchup = {
  eventId?: string | null;
  awayTeam?: string | null;
  homeTeam?: string | null;
  awayAbbr?: string | null;
  homeAbbr?: string | null;
  date?: string | null;
  status?: string | null;
  week?: number;
};

type WeekSchedule = {
  week: number;
  matchups: ApiMatchup[];
};

type SeasonSchedulePayload = {
  season?: number;
  weeks?: WeekSchedule[];
  totalGames?: number;
  error?: string;
};

type SheetGame = ApiMatchup & {
  kickoff: Date;
  dayKey: string;
  dayLabel: string;
  timeLabel: string;
};

const PT = "America/Los_Angeles";

const NFL_TEAMS: Array<{ abbr: string; name: string }> = [
  { abbr: "ARI", name: "Arizona Cardinals" },
  { abbr: "ATL", name: "Atlanta Falcons" },
  { abbr: "BAL", name: "Baltimore Ravens" },
  { abbr: "BUF", name: "Buffalo Bills" },
  { abbr: "CAR", name: "Carolina Panthers" },
  { abbr: "CHI", name: "Chicago Bears" },
  { abbr: "CIN", name: "Cincinnati Bengals" },
  { abbr: "CLE", name: "Cleveland Browns" },
  { abbr: "DAL", name: "Dallas Cowboys" },
  { abbr: "DEN", name: "Denver Broncos" },
  { abbr: "DET", name: "Detroit Lions" },
  { abbr: "GB", name: "Green Bay Packers" },
  { abbr: "HOU", name: "Houston Texans" },
  { abbr: "IND", name: "Indianapolis Colts" },
  { abbr: "JAX", name: "Jacksonville Jaguars" },
  { abbr: "KC", name: "Kansas City Chiefs" },
  { abbr: "LAC", name: "Los Angeles Chargers" },
  { abbr: "LAR", name: "Los Angeles Rams" },
  { abbr: "LV", name: "Las Vegas Raiders" },
  { abbr: "MIA", name: "Miami Dolphins" },
  { abbr: "MIN", name: "Minnesota Vikings" },
  { abbr: "NE", name: "New England Patriots" },
  { abbr: "NO", name: "New Orleans Saints" },
  { abbr: "NYG", name: "New York Giants" },
  { abbr: "NYJ", name: "New York Jets" },
  { abbr: "PHI", name: "Philadelphia Eagles" },
  { abbr: "PIT", name: "Pittsburgh Steelers" },
  { abbr: "SF", name: "San Francisco 49ers" },
  { abbr: "SEA", name: "Seattle Seahawks" },
  { abbr: "TB", name: "Tampa Bay Buccaneers" },
  { abbr: "TEN", name: "Tennessee Titans" },
  { abbr: "WAS", name: "Washington Commanders" },
];

function fullTeamName(name?: string | null, abbr?: string | null) {
  // ESPN normally supplies displayName. The fallback map ensures complete city/team
  // names when it only supplies an abbreviation or a shortened name.
  const normalized = (abbr || "").toUpperCase();
  const fallback = NFL_TEAMS.find((team) => team.abbr === normalized)?.name;
  if (name && /\s/.test(name.trim())) return name.trim();
  return fallback || name?.trim() || "TBD";
}

function teamAbbr(name?: string | null, abbr?: string | null) {
  if (abbr?.trim()) return abbr.trim().toUpperCase();
  const normalizedName = (name || "").toLowerCase();
  const match = NFL_TEAMS.find((team) => team.name.toLowerCase() === normalizedName);
  return match?.abbr || "TBD";
}

function getDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: PT,
    weekday: "long",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    key: `${get("year")}-${get("month")}-${get("day")}`,
    label: `${get("weekday")}, ${get("month")} ${get("day")}`,
  };
}

function timePT(date: Date) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: PT,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date).toLowerCase();
}

function getSuggestedWeek(weeks: WeekSchedule[]) {
  const now = Date.now();
  for (const week of weeks) {
    const hasUpcomingGame = week.matchups.some((game) => {
      if (!game.date) return false;
      const kickoff = new Date(game.date).getTime();
      return Number.isFinite(kickoff) && kickoff >= now;
    });
    if (hasUpcomingGame) return week.week;
  }
  return weeks.length ? weeks[weeks.length - 1].week : 1;
}

export default function PickemSheetPage() {
  const [payload, setPayload] = useState<SeasonSchedulePayload | null>(null);
  const [selectedWeek, setSelectedWeek] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);
  const [error, setError] = useState("");
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [downloadingImage, setDownloadingImage] = useState(false);
  const [imageError, setImageError] = useState("");
  const sheetRef = useRef<HTMLElement>(null);
  const hasLoadedRef = useRef(false);

  const loadSchedule = useCallback(async () => {
    const isInitialLoad = !hasLoadedRef.current;
    if (isInitialLoad) setLoading(true);
    else setRefreshing(true);

    try {
      // The timestamp also prevents an intermediary from reusing an old URL response.
      const response = await fetch(`/api/season-schedule?refresh=${Date.now()}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(failure?.error || `Season schedule request failed (${response.status})`);
      }

      const data = (await response.json()) as SeasonSchedulePayload;
      if (!Array.isArray(data.weeks) || data.weeks.length === 0) {
        throw new Error(data.error || "ESPN did not return the season schedule.");
      }

      setPayload(data);
      setSelectedWeek((current) => {
        if (current > 0 && data.weeks?.some((week) => week.week === current)) return current;
        return getSuggestedWeek(data.weeks ?? []);
      });
      setError("");
      setLastRefreshed(new Date());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load the full NFL season schedule.");
    } finally {
      setLoading(false);
      setRefreshing(false);
      hasLoadedRef.current = true;
    }
  }, []);

  useEffect(() => {
    void loadSchedule();
    const timer = window.setInterval(() => void loadSchedule(), 30 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [loadSchedule]);

  const downloadSheetImage = useCallback(async () => {
    const sheet = sheetRef.current;
    if (!sheet) return;

    setDownloadingImage(true);
    setImageError("");

    try {
      await document.fonts.ready;
      const blob = await toBlob(sheet, {
        cacheBust: true,
        backgroundColor: "#ffffff",
        pixelRatio: 2,
        width: sheet.scrollWidth,
        height: sheet.scrollHeight,
        style: { margin: "0", boxShadow: "none" },
      });

      if (!blob) throw new Error("Image generation returned an empty file.");

      const imageUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = imageUrl;
      link.download = `NFL-Pickem-Week-${selectedWeek}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(imageUrl), 2000);
    } catch (err) {
      console.error("Pick’em sheet image download failed:", err);
      setImageError("Unable to create the image. Please try again or use Print / Save PDF.");
    } finally {
      setDownloadingImage(false);
    }
  }, [selectedWeek]);

  const selectedSchedule = useMemo(
    () => payload?.weeks?.find((week) => week.week === selectedWeek),
    [payload, selectedWeek]
  );

  const games = useMemo<SheetGame[]>(() => {
    return (selectedSchedule?.matchups ?? [])
      .filter((game) => game.date && game.homeTeam && game.awayTeam)
      .map((game) => {
        const kickoff = new Date(game.date as string);
        const day = getDateParts(kickoff);
        return {
          ...game,
          kickoff,
          dayKey: day.key,
          dayLabel: day.label,
          timeLabel: timePT(kickoff),
        };
      })
      .filter((game) => !Number.isNaN(game.kickoff.getTime()))
      .sort((a, b) => a.kickoff.getTime() - b.kickoff.getTime());
  }, [selectedSchedule]);

  const groups = useMemo(() => {
    const map = new Map<string, { label: string; games: SheetGame[] }>();
    for (const game of games) {
      if (!map.has(game.dayKey)) map.set(game.dayKey, { label: game.dayLabel, games: [] });
      map.get(game.dayKey)!.games.push(game);
    }
    return Array.from(map.values());
  }, [games]);

  const byeTeams = useMemo(() => {
    const playing = new Set(
      games.flatMap((game) => [
        teamAbbr(game.awayTeam, game.awayAbbr),
        teamAbbr(game.homeTeam, game.homeAbbr),
      ])
    );
    return NFL_TEAMS.filter((team) => !playing.has(team.abbr));
  }, [games]);

  // The final scheduled game in kickoff order supplies the tiebreaker matchup.
  const mondayNightGame = games.length > 0 ? games[games.length - 1] : null;

  return (
    <main className={styles.page}>
      <div className={styles.toolbar}>
        <Link href="/" className={styles.navLink}>← Back to Pick’ems</Link>
        <div className={styles.actions}>
          <button
            type="button"
            onClick={() => void loadSchedule()}
            className={styles.actionButton}
            disabled={refreshing || loading}
            aria-live="polite"
          >
            {refreshing ? "Refreshing…" : "↻ Refresh Season"}
          </button>
          <button
            type="button"
            onClick={() => void downloadSheetImage()}
            className={styles.actionButton}
            disabled={downloadingImage || loading || games.length === 0}
          >
            {downloadingImage ? "Creating Image…" : "↓ Download Image"}
          </button>
          <button type="button" onClick={() => window.print()} className={styles.actionButton}>
            Print / Save PDF
          </button>
        </div>
      </div>

      <div className={styles.helpText} aria-live="polite">
        {refreshing
          ? "Checking ESPN for the latest season schedule…"
          : lastRefreshed
            ? `Schedule checked: ${lastRefreshed.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" })}`
            : "Schedule has not been refreshed yet."}
      </div>
      {imageError && <p className={styles.error} role="alert">{imageError}</p>}

      <section ref={sheetRef} className={styles.sheet} aria-label="Printable NFL pick sheet">
        <header className={styles.sheetHeader}>
          <h1>WEEK {selectedWeek || "—"} PICK SHEET</h1>
          <div className={styles.season}>{payload?.season ?? "NFL"}</div>
        </header>

        <div className={styles.weekPicker}>
          <label htmlFor="pickem-week">Choose week:</label>
          <select
            id="pickem-week"
            value={selectedWeek}
            onChange={(event) => setSelectedWeek(Number(event.target.value))}
            disabled={!payload?.weeks?.length}
          >
            {(payload?.weeks ?? []).map((week) => (
              <option key={week.week} value={week.week}>
                Week {week.week} ({week.matchups.length} games)
              </option>
            ))}
          </select>
          <span>{payload?.totalGames ?? 0} season games loaded</span>
        </div>

        {loading && <p className={styles.message}>Loading all 18 weeks of the NFL schedule…</p>}
        {error && <p className={styles.error}>{error} — check that /api/season-schedule is available.</p>}
        {!loading && !error && games.length === 0 && (
          <p className={styles.message}>No games were returned for Week {selectedWeek}.</p>
        )}

        {games.length > 0 && (
          <>
            <div className={styles.columnHeading}>
              <span>MATCHUPS</span>
              <strong>TIME (PT)</strong>
            </div>

            {groups.map((group) => (
              <section className={styles.dayGroup} key={group.label}>
                <h2>{group.label}</h2>
                {group.games.map((game) => {
                  const key = game.eventId || `${game.awayAbbr}-${game.homeAbbr}-${game.date}`;
                  return (
                    <div className={styles.gameRow} key={key}>
                      <label className={styles.pickSide} aria-label={`Pick ${fullTeamName(game.awayTeam, game.awayAbbr)}`}>
                        <input
                          type="checkbox"
                          checked={!!checked[`${key}-away`]}
                          onChange={(event) => setChecked((old) => ({
                            ...old,
                            [`${key}-away`]: event.target.checked,
                            [`${key}-home`]: event.target.checked ? false : old[`${key}-home`],
                          }))}
                        />
                        <span>{fullTeamName(game.awayTeam, game.awayAbbr)}</span>
                      </label>

                      <span className={styles.versus}>at</span>

                      <label className={styles.pickSide} aria-label={`Pick ${fullTeamName(game.homeTeam, game.homeAbbr)}`}>
                        <span>{fullTeamName(game.homeTeam, game.homeAbbr)}</span>
                        <input
                          type="checkbox"
                          checked={!!checked[`${key}-home`]}
                          onChange={(event) => setChecked((old) => ({
                            ...old,
                            [`${key}-home`]: event.target.checked,
                            [`${key}-away`]: event.target.checked ? false : old[`${key}-away`],
                          }))}
                        />
                      </label>

                      <time className={styles.gameTime} dateTime={game.kickoff.toISOString()}>
                        {game.timeLabel}
                      </time>
                    </div>
                  );
                })}
              </section>
            ))}

            {byeTeams.length > 0 && (
              <p className={styles.byeLine}>
                <strong>Byes:</strong> {byeTeams.map((team) => team.name).join(", ")}
              </p>
            )}

            <section className={styles.tieBreaker} aria-label="Monday Night Football tiebreaker">
              <div className={styles.playerLine}>
                <strong>Player Name:</strong>
                <span className={styles.writeLine} aria-hidden="true" />
              </div>

              <p className={styles.tieBreakerInstruction}>
                TieBreaker: Total points scored on the Monday Night Football Game!
              </p>

              <div className={styles.tieGame}>
                TieBreaker Game: {mondayNightGame
                  ? `${teamAbbr(mondayNightGame.awayTeam, mondayNightGame.awayAbbr)} @ ${teamAbbr(mondayNightGame.homeTeam, mondayNightGame.homeAbbr)}`
                  : "TBD"}
              </div>

              <div className={styles.totalLine}>
                <strong>
                  ({mondayNightGame
                    ? `${teamAbbr(mondayNightGame.awayTeam, mondayNightGame.awayAbbr)} + ${teamAbbr(mondayNightGame.homeTeam, mondayNightGame.homeAbbr)}`
                    : "AWAY + HOME"} total points scored):
                </strong>
                <span className={styles.totalWriteLine} aria-hidden="true" />
              </div>
            </section>
          </>
        )}
      </section>

      <p className={styles.helpText}>
        All 18 regular-season weeks are loaded from ESPN. Select any week to view or print its Pick’em sheet.
        Games are listed chronologically and kickoff times are shown in Pacific Time.
      </p>
    </main>
  );
}
