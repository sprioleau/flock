import { FLOW_EDIT_NODE_TYPES } from "./FlowEditNodes";
import { FLOW_SOURCE_NODE_TYPES } from "./FlowNodes";

/*
  Every node kind's canvas component, for React Flow's nodeTypes.
*/
export const FLOW_NODE_TYPES = { ...FLOW_SOURCE_NODE_TYPES, ...FLOW_EDIT_NODE_TYPES };
