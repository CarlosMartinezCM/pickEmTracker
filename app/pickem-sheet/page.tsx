"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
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
const FULL_TEAM_NAMES: Record<string, string> = {
  ARI: "Arizona", ATL: "Atlanta", BAL: "Baltimore", BUF: "Buffalo",
  CAR: "Carolina", CHI: "Chicago", CIN: "Cincinnati", CLE: "Cleveland",
  DAL: "Dallas", DEN: "Denver", DET: "Detroit", GB: "Green Bay",
  HOU: "Houston", IND: "Indianapolis", JAX: "Jacksonville", KC: "Kansas City",
  LAC: "LA Chargers", LAR: "LA Rams", LV: "Las Vegas", MIA: "Miami",
  MIN: "Minnesota", NE: "New England", NO: "New Orleans", NYG: "NY Giants",
  NYJ: "NY Jets", PHI: "Philadelphia", PIT: "Pittsburgh", SF: "San Francisco",
  SEA: "Seattle", TB: "Tampa Bay", TEN: "Tennessee", WAS: "Washington", WSH: "Washington",
};

function teamName(name?: string | null, abbr?: string | null) {
  if (abbr && FULL_TEAM_NAMES[abbr.toUpperCase()]) return FULL_TEAM_NAMES[abbr.toUpperCase()];
  if (!name) return abbr || "TBD";
  return name.replace(/\s+(Football Team|Packers|Bears)$/i, "");
}

function getDateParts(date: Date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: PT, weekday: "long", month: "short", day: "numeric", year: "numeric",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return {
    key: `${get("year")}-${get("month")}-${get("day")}`,
    label: `${get("weekday")}, ${get("month")} ${get("day")}`,
  };
}

function timePT(date: Date) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: PT, hour: "numeric", minute: "2-digit", hour12: true,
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
  const [error, setError] = useState("");
  const [checked, setChecked] = useState<Record<string, boolean>>({});

  const loadSchedule = useCallback(async () => {
    try {
      const response = await fetch("/api/season-schedule", { cache: "no-store" });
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
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load the full NFL season schedule.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSchedule();
    const timer = window.setInterval(() => void loadSchedule(), 30 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [loadSchedule]);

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
        return { ...game, kickoff, dayKey: day.key, dayLabel: day.label, timeLabel: timePT(kickoff) };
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

  // The last scheduled kickoff of the selected week is used for the MNF
  // tiebreaker prompt, which also covers weeks when the final game is shifted.
  const mondayNightGame = games.length > 0 ? games[games.length - 1] : null;

  const handlePrint = () => window.print();

  return (
    <main className={styles.page}>
      <div className={styles.toolbar}>
        <Link href="/" className={styles.navLink}>← Back to Pick’ems</Link>
        <div className={styles.actions}>
          <button type="button" onClick={() => void loadSchedule()} className={styles.actionButton}>
            ↻ Refresh Season
          </button>
          <button type="button" onClick={handlePrint} className={styles.actionButton}>
            Print / Save PDF
          </button>
        </div>
      </div>

      <section className={styles.sheet} aria-label="Printable NFL pick sheet">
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
          
        </div>

        {loading && <p className={styles.message}>Loading all 18 weeks of the NFL schedule…</p>}
        {error && <p className={styles.error}>{error} — check that /api/season-schedule is available.</p>}
        {!loading && !error && games.length === 0 && (
          <p className={styles.message}>No games were returned for Week {selectedWeek}.</p>
        )}

        {games.length > 0 && (
          <>
            <div className={styles.columnHeading}>
              <span />
              <strong>TIME (PT)</strong>
            </div>

            {groups.map((group) => (
              <section className={styles.dayGroup} key={group.label}>
                <h2>{group.label}</h2>
                {group.games.map((game) => {
                  const key = game.eventId || `${game.awayAbbr}-${game.homeAbbr}-${game.date}`;
                  return (
                    <div className={styles.gameRow} key={key}>
                      <label className={styles.pickSide} aria-label={`Pick ${teamName(game.awayTeam, game.awayAbbr)}`}>
                        <input
                          type="checkbox"
                          checked={!!checked[`${key}-away`]}
                          onChange={(event) => setChecked((old) => ({
                            ...old, [`${key}-away`]: event.target.checked,
                          }))}
                        />
                        <span>{teamName(game.awayTeam, game.awayAbbr)}</span>
                      </label>

                      <span className={styles.versus}>at</span>

                      <label className={styles.pickSide} aria-label={`Pick ${teamName(game.homeTeam, game.homeAbbr)}`}>
                        <span>{teamName(game.homeTeam, game.homeAbbr)}</span>
                        <input
                          type="checkbox"
                          checked={!!checked[`${key}-home`]}
                          onChange={(event) => setChecked((old) => ({
                            ...old, [`${key}-home`]: event.target.checked,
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

            <footer className={styles.sheetFooter}>
              <span>Pick one team in each matchup.</span>
              <span>* Times subject to change</span>
            </footer>

            {mondayNightGame && (
              <section className={styles.tieBreaker} aria-label="Monday Night Football tiebreaker">
                <h2 className={styles.tieBreakerTitle}>Monday Night Football — TieBreaker</h2>

                <div className={styles.playerLine}>
                  <span>Player Name:</span>
                  <span className={styles.writeLine} aria-hidden="true" />
                </div>

                <p className={styles.tieBreakerInstruction}>
                  TieBreaker: Total points scored in the Monday Night Football game!
                </p>

                <div className={styles.tieGame}>
                  Game: {teamName(mondayNightGame.awayTeam, mondayNightGame.awayAbbr)} @{" "}
                  {teamName(mondayNightGame.homeTeam, mondayNightGame.homeAbbr)}
                </div>

                <div className={styles.totalLine}>
                  <span>
                    ({teamName(mondayNightGame.awayTeam, mondayNightGame.awayAbbr)} +{" "}
                    {teamName(mondayNightGame.homeTeam, mondayNightGame.homeAbbr)} total points scored):
                  </span>
                  <span className={styles.totalWriteLine} aria-hidden="true" />
                </div>
              </section>
            )}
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
