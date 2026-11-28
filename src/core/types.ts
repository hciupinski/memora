export type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;
export interface JsonObject {
  [key: string]: JsonValue;
}
export interface Component extends JsonObject {
  id: string;
  component: string;
}
export interface SurfaceContent {
  catalogId: string;
  components: Component[];
  dataModel: JsonObject;
}
export interface SurfaceSnapshot extends SurfaceContent {
  id: string;
  name: string;
  description: string;
  tags: string[];
  pinned: boolean;
  protocolVersion: '1.0';
  catalogVersion: '1.0.0';
  revision: number;
  producerId: string;
  createdAt: string;
  updatedAt: string;
}
export interface Principal {
  id: string;
  kind: 'owner' | 'producer';
  scopes: ('read' | 'publish' | 'notify')[];
}
export interface SurfaceEvent {
  id: string;
  surfaceId: string;
  revision: number;
  type: 'updated' | 'deleted';
}
