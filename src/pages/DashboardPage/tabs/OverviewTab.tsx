import { BookOpen } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import RankingTable from "../components/RankingTable/RankingTable";
import ReadingHeatMap from "../components/ReadingHeatmap";
import WeeklyStreak from "../components/WeeklyStreak";
import ReadingStatsCard from "../components/ReadingStatsCard";
import ReadingTable from "../components/ReadingTable/ReadingTable";
import useReadingStats from "../../../hooks/useReadingStats";
import { lazy, Suspense } from "react";

// recharts (~380 KB) loads after the rest of the dashboard is on screen.
const ReadingCharts = lazy(() => import("../components/ReadingCharts/ReadingCharts"));
import {
  panelStagger,
  softFadeUp,
  springFast,
} from "../../../utils/motionPresets";
import ContinueReading from "../components/ContinueReading";
import { useLibrarySummary } from "../hooks/useDashboardData";
import RegisterReadingForm from "../components/RegisterReading/RegisterReadingForm";

const ICON_SIZE = 16;
const STROKE_WIDTH = 1.5;

export default function OverviewTab() {
  const reduceMotion = useReducedMotion();

  const { isLoading } = useReadingStats();

  const { data: librarySummary } = useLibrarySummary();
  const hasBooksInProgress = (librarySummary?.continueReading.length ?? 0) > 0;

  const panelTransition = reduceMotion ? { duration: 0 } : springFast;
  const hoverMotion = reduceMotion ? undefined : { y: -2 };

  return (
    <motion.div
      className="space-y-4"
      variants={reduceMotion ? undefined : panelStagger}
      initial={reduceMotion ? false : "hidden"}
      animate="visible"
    >
      <motion.section
        className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 xl:grid-cols-3"
        variants={reduceMotion ? undefined : panelStagger}
      >
        {isLoading ? (
          <>
            <motion.div
              className="min-w-0 rounded-sm border border-border bg-surface md:col-span-2"
              variants={reduceMotion ? undefined : softFadeUp}
              transition={panelTransition}
            >
              <div className="m-8 h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
            </motion.div>
            <motion.div
              className="min-w-0 overflow-y-auto rounded-sm border border-border bg-surface"
              variants={reduceMotion ? undefined : softFadeUp}
              transition={panelTransition}
            >
              <RankingTable />
            </motion.div>
          </>
        ) : (
          <>
            <motion.div
              className="min-w-0 rounded-sm border border-border bg-surface md:col-span-2"
              variants={reduceMotion ? undefined : softFadeUp}
              transition={panelTransition}
              whileHover={hoverMotion}
            >
              <Suspense fallback={<div className="min-h-[18rem]" />}>
                <ReadingCharts />
              </Suspense>
            </motion.div>
            <motion.div
              className="min-w-0 overflow-y-auto rounded-sm border border-border bg-surface"
              variants={reduceMotion ? undefined : softFadeUp}
              transition={panelTransition}
              whileHover={hoverMotion}
            >
              <RankingTable />
            </motion.div>
          </>
        )}
        <motion.div
          className="h-full min-w-0 overflow-x-auto rounded-sm border border-border bg-surface"
          variants={reduceMotion ? undefined : softFadeUp}
          transition={panelTransition}
          whileHover={hoverMotion}
        >
          <ReadingHeatMap />
        </motion.div>
        <motion.div
          className="h-full min-w-0 rounded-sm bg-surface"
          variants={reduceMotion ? undefined : softFadeUp}
          transition={panelTransition}
          whileHover={hoverMotion}
        >
          <WeeklyStreak />
        </motion.div>
        <motion.div
          className="h-full min-w-0 rounded-sm bg-surface"
          variants={reduceMotion ? undefined : softFadeUp}
          transition={panelTransition}
          whileHover={hoverMotion}
        >
          <ReadingStatsCard />
        </motion.div>
      </motion.section>

      {hasBooksInProgress && (
        <motion.section
          variants={reduceMotion ? undefined : softFadeUp}
          transition={panelTransition}
        >
          <ContinueReading />
        </motion.section>
      )}

      <motion.section
        variants={reduceMotion ? undefined : softFadeUp}
        transition={panelTransition}
      >
        <RegisterReadingForm />
      </motion.section>

      <motion.section
        variants={reduceMotion ? undefined : softFadeUp}
        transition={panelTransition}
      >
        <motion.div
          className="min-w-0 rounded-sm border border-border bg-surface p-4"
          whileHover={hoverMotion}
        >
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <BookOpen
                size={ICON_SIZE}
                className="text-foreground-subtle"
                strokeWidth={STROKE_WIDTH}
              />
            </div>
            <div className="flex items-center gap-2">
            </div>
          </div>
          <ReadingTable />
        </motion.div>
      </motion.section>
    </motion.div>
  );
}
