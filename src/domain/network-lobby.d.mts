import type { PartyLook, PartyRules } from './lobby-rules.mjs';

export interface LobbyPlayer {
  uid:string;
  sessionId:string;
  name:string;
  slot:number;
  bot:boolean;
  difficulty:number;
  look:PartyLook;
  ready:boolean;
  online:boolean;
  hp:number;
  keys:number;
  goblets:number;
  nodeId:number;
}

export interface LobbyState {
  rules:PartyRules;
  hostSessionId:string;
  players:Record<string, LobbyPlayer>;
  chat:{name:string;text:string}[];
  revision:number;
}

export type LobbyResult = {ok:true} | {ok:false;error:string};
export type LobbyCommand = 'toggle_ready' | 'lobby_rules' | 'lobby_sit' | 'lobby_bot' | 'lobby_profile' | 'lobby_chat' | 'start_match';
export function createLobby():LobbyState;
export function joinLobby(state:LobbyState, id:string, name:unknown):LobbyResult;
export function leaveLobby(state:LobbyState, id:string):LobbyResult;
export function applyLobbyCommand(state:LobbyState, id:string, type:string, payload?:unknown):LobbyResult;
