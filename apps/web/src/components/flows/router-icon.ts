import { createLucideIcon } from "lucide-react";

/*
  Router's icon: two open paths come in from the left, merge and leave as
  one wire with an arrowhead on the right, the way a Router collects many
  inputs into one list.
*/
export const RouterMergeIcon = createLucideIcon("router-merge", [
  ["path", { d: "M3 4c4 0 4 8 8 8", key: "upper" }],
  ["path", { d: "M3 20c4 0 4-8 8-8", key: "lower" }],
  ["path", { d: "M11 12h10", key: "out" }],
  ["path", { d: "m17 8 4 4-4 4", key: "head" }],
]);
