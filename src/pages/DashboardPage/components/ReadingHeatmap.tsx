import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import HeatMap from "@uiw/react-heat-map";
import getReadings from "../../../utils/getReadings";
import { HeatmapSkeleton } from "../../../components/skeletons";
import EmptyPrompt from "../../../components/ui/EmptyPrompt";
import { useNavigate } from "react-router-dom";
import { BookOpen, CalendarDays } from "lucide-react";
import {
  getShortMonthNames,
  getWeekdayInitials,
  useLanguage,
  useTranslation,
} from "../../../i18n";

const ICON_SIZE = 16;
const STROKE_WIDTH = 1.5;

interface HeatmapData {
  date: string;
  count: number;
}

async function fetchHeatmapData(): Promise<HeatmapData[]> {
  const readings = await getReadings();

  const heatmapData = Object.values(
    readings.reduce<Record<string, HeatmapData>>(
      (acc, { reading_date, pages }) => {
        const [year, month, day] = reading_date.split("-").map(Number);
        const dateObj = new Date(year, month - 1, day);
        const yearStr = String(dateObj.getFullYear());
        const monthStr = String(dateObj.getMonth() + 1).padStart(2, "0");
        const dayStr = String(dateObj.getDate()).padStart(2, "0");
        const date = `${yearStr}/${monthStr}/${dayStr}`;

        acc[date] = {
          date,
          count: (acc[date]?.count || 0) + pages,
        };

        return acc;
      },
      {}
    )
  );

  return heatmapData;
}

export function ReadingHeatMap() {
  const { t } = useTranslation();
  const { language } = useLanguage();
  const navigate = useNavigate();
  const { data: value, isLoading, isError, error } = useQuery<HeatmapData[]>({
    queryKey: ["heatmap"],
    queryFn: fetchHeatmapData,
  });

  const { startDate, endDate } = useMemo(() => {
    let start = new Date();
    let end = new Date();
    
    if (value && value.length > 0) {
      const dates = value.map(d => d.date).sort();
      const firstDate = dates[0];
      const [year, month, day] = firstDate.split("/").map(Number);
      start = new Date(year, month - 1, day);
      end = new Date(start);
      end.setMonth(end.getMonth() + 7);
    } else {
      start.setDate(start.getDate() - 60);
      end.setDate(end.getDate() + 60);
      end.setMonth(end.getMonth() + 7);
    }
    
    return { startDate: start, endDate: end };
  }, [value]);

  const darkPanelColors = useMemo((): Record<number, string> => {
    if (!value || value.length === 0) {
      return {
        0: "var(--surface-muted)",
        1: "color-mix(in srgb, var(--primary) 18%, var(--surface))",
        2: "color-mix(in srgb, var(--primary) 22%, var(--surface))",
        3: "color-mix(in srgb, var(--primary) 28%, var(--surface))",
        4: "color-mix(in srgb, var(--primary) 36%, var(--surface))",
        5: "color-mix(in srgb, var(--primary) 44%, var(--surface))",
        6: "color-mix(in srgb, var(--primary) 52%, var(--surface))",
        7: "color-mix(in srgb, var(--primary) 62%, var(--surface))",
        8: "color-mix(in srgb, var(--primary) 74%, var(--surface))",
        9: "color-mix(in srgb, var(--primary) 88%, var(--surface))",
      };
    }


    const colors = [
      "var(--surface-muted)",
      "color-mix(in srgb, var(--primary) 18%, var(--surface))",
      "color-mix(in srgb, var(--primary) 22%, var(--surface))",
      "color-mix(in srgb, var(--primary) 28%, var(--surface))",
      "color-mix(in srgb, var(--primary) 36%, var(--surface))",
      "color-mix(in srgb, var(--primary) 44%, var(--surface))",
      "color-mix(in srgb, var(--primary) 52%, var(--surface))",
      "color-mix(in srgb, var(--primary) 62%, var(--surface))",
      "color-mix(in srgb, var(--primary) 74%, var(--surface))",
      "color-mix(in srgb, var(--primary) 88%, var(--surface))",
    ];

    return colors;
  }, [value]);

  const getColorIndex = (count: number) => {
    if (!value || value.length === 0 || count === 0) return 0;
    
    const counts = value.map(d => d.count);
    const min = Math.min(...counts);
    const max = Math.max(...counts);
    const range = max - min || 1;
    
    const normalized = (count - min) / range;
    return Math.min(9, Math.floor(normalized * 9) + 1);
  };

  if (isLoading) {
    return <HeatmapSkeleton />;
  }

  if (isError) {
    return (
      <div className="flex flex-col items-center justify-center bg-surface text-foreground rounded-sm h-full p-4">
        <div className="flex-1 flex items-center justify-center text-destructive text-sm">
          {t("dashboard:heatmap.error", { message: error?.message ?? "" })}
        </div>
      </div>
    );
  }

  if (!value || value.length === 0) {
    return (
      <EmptyPrompt
        className="h-full"
        icon={<CalendarDays size={18} />}
        title={t("dashboard:empty.heatmapTitle")}
        description={t("dashboard:empty.heatmapText")}
        action={{ label: t("dashboard:empty.heatmapAction"), icon: <BookOpen size={14} />, onClick: () => navigate("/library") }}
      />
    );
  }

  const rectRender = (
    props: React.SVGProps<SVGRectElement>,
    data: HeatmapData & { date: string; column: number; row: number; index: number }
  ) => {
    const tooltipContent = data.count
      ? t("common:units.pageShort", { count: data.count })
      : t("dashboard:heatmap.noData");
    
    const colorIndex = getColorIndex(data.count || 0);
    const fillColor = darkPanelColors[colorIndex];

    return (
      <rect {...props} fill={fillColor}>
        <title className="">{`${data.date}: ${tooltipContent}`}</title>
      </rect>
    );
  };

  return (
    <div className="flex flex-col bg-surface text-foreground rounded-sm  h-full p-4">
      <div className="flex items-center justify-start gap-2 mb-2">
        <CalendarDays size={ICON_SIZE} className="text-foreground-subtle" strokeWidth={STROKE_WIDTH} />
      </div>
      <div className="flex flex-col h-full w-full justify-center items-center">
        <div className="w-full">
        <HeatMap
          value={value || []}
          startDate={startDate}
          endDate={endDate}
          rectSize={12}
          space={6}
          weekLabels={getWeekdayInitials(language)}
          monthLabels={getShortMonthNames(language)}
          monthPlacement="top"
          panelColors={darkPanelColors}
          rectProps={{ rx: 2 }}
          legendCellSize={0}
          style={{ color: "var(--foreground)", width: "100%" }}
          rectRender={rectRender}
        />
      </div>
      </div>
    </div>
  );
}

export default ReadingHeatMap;
