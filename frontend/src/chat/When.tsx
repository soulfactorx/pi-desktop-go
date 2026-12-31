import { createContext, useContext, useEffect, useState } from "react";
import { at } from "../mate/labels";

const startOfDay = () => new Date().setHours(0, 0, 0, 0);

/** The day it is, for the times below it: "today" doesn't stay true. */
export const Today = createContext(0);

export function useToday(): number {
  const [today, setToday] = useState(startOfDay);
  useEffect(() => {
    const timer = setInterval(() => setToday(startOfDay()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return today;
}

/** When something was said; all of it under the mouse. */
export function When({ ms }: { ms: number }) {
  const today = useContext(Today) || startOfDay();
  const date = new Date(ms);
  return (
    <time dateTime={date.toISOString()} title={date.toLocaleString("ko-KR")}>
      {at(ms, today)}
    </time>
  );
}
