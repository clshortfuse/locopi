/*
 * Compatibility shim for microsoft/vscode 1.129.0's chatProvider proposal.
 * The proposal references ChatLocation without including its declaration.
 */

declare module "vscode" {
  export enum ChatLocation {
    Panel = 1,
    Terminal = 2,
    Notebook = 3,
    Editor = 4
  }
}