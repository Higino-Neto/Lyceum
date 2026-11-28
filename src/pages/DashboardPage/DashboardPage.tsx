import { motion, useReducedMotion } from "motion/react";
import { SelectedUsersProvider } from "../../contexts/SelectedUsersContext";
import OverviewTab from "./tabs/OverviewTab";
import "./dashboard.css";

export default function Dashboard() {
  const reduceMotion = useReducedMotion();

  return (
    <SelectedUsersProvider>
      <motion.div
        className="min-h-screen bg-background text-foreground"
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: reduceMotion ? 0 : 0.18 }}
      >
        <main className="dashboard-viz flex-1 overflow-auto p-4">
          <OverviewTab />
        </main>
      </motion.div>
    </SelectedUsersProvider>
  );
}
