// .wmind 文件格式的类型定义。字段说明见 docs/superpowers/specs 与 skills/weilanx-mind-map/references/format.md

export type Structure = "map" | "logic" | "org" | "tree";
export const STRUCTURES: Structure[] = ["map", "logic", "org", "tree"];

export type Shape = "rect" | "rounded" | "capsule" | "ellipse" | "underline" | "none";
export const SHAPES: Shape[] = ["rect", "rounded", "capsule", "ellipse", "underline", "none"];

/** 画法:标准几何线条 / Excalidraw 风格手绘 */
export type Look = "standard" | "hand";
export const LOOKS: Look[] = ["standard", "hand"];

/** 手绘画法的填充样式(rough.js 的 fillStyle);none 表示只描边不填充 */
export type FillStyle = "hachure" | "cross-hatch" | "solid" | "dots" | "dashed" | "zigzag" | "none";
export const FILL_STYLES: FillStyle[] = ["hachure", "cross-hatch", "solid", "dots", "dashed", "zigzag", "none"];

export type TextAlign = "left" | "center" | "right";
export const TEXT_ALIGNS: TextAlign[] = ["left", "center", "right"];

export type LineStyle = "curve" | "straight" | "elbow";
export const LINE_STYLES: LineStyle[] = ["curve", "straight", "elbow"];

export interface Point {
  x: number;
  y: number;
}

/** 节点样式:只写与主题默认值不同的键 */
export interface Style {
  fill?: string;
  border?: string;
  borderWidth?: number;
  shape?: Shape;
  textColor?: string;
  fontSize?: number;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  lineColor?: string;
  lineWidth?: number;
  /** 节点连向子节点的线;联系线另支持 dashed / solid */
  lineStyle?: LineStyle | "dashed" | "solid";
  /** 手绘画法下的填充样式,覆盖文档默认值 */
  fillStyle?: FillStyle;
  /** 节点内容对齐,默认居中 */
  textAlign?: TextAlign;
  [key: string]: unknown;
}

/** 概括 / 外框:作用于某个节点从 from 到 to 的一段直接子节点 */
export interface Range {
  id: string;
  from: string;
  to: string;
  text?: string;
  style?: Style;
  [key: string]: unknown;
}

/** 节点图片:src 为相对 .wmind 所在目录的路径;width / height 为节点上的显示尺寸 */
export interface TopicImage {
  src: string;
  width?: number;
  height?: number;
  [key: string]: unknown;
}

/** 节点图片默认最大显示宽度 */
export const IMAGE_MAX_WIDTH = 240;

export interface Topic {
  id: string;
  text: string;
  collapsed?: boolean;
  structure?: Structure;
  /** 仅自由主题:相对中心主题中心点的坐标(自由主题左上角) */
  position?: Point;
  style?: Style;
  markers?: string[];
  labels?: string[];
  note?: string;
  link?: string;
  image?: TopicImage;
  summaries?: Range[];
  boundaries?: Range[];
  children?: Topic[];
  [key: string]: unknown;
}

export interface Relationship {
  id: string;
  from: string;
  to: string;
  text?: string;
  /** 两个控制点,分别相对 from / to 节点中心的偏移 */
  controls?: [Point, Point];
  style?: Style;
  [key: string]: unknown;
}

export interface MindDoc {
  $schema?: string;
  version: number;
  theme?: string;
  look?: Look;
  /** 手绘画法下有底色节点的默认填充样式,默认 hachure */
  fillStyle?: FillStyle;
  structure?: Structure;
  root: Topic;
  relationships?: Relationship[];
  floating?: Topic[];
  [key: string]: unknown;
}

export const FORMAT_VERSION = 1;
export const DEFAULT_THEME = "classic";
export const DEFAULT_STRUCTURE: Structure = "map";
export const DEFAULT_LOOK: Look = "standard";
export const DEFAULT_FILL_STYLE: FillStyle = "hachure";

/** 解析 / 校验发现的问题 */
export interface Issue {
  level: "warn" | "error";
  message: string;
  /** 相关对象 id */
  id?: string;
}
