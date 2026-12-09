const {contextBridge,ipcRenderer}=require('electron');

const homeArgument=process.argv.find(arg=>arg.startsWith('--riichi-home='));
if(process.isMainFrame&&homeArgument){
 const home=homeArgument.slice('--riichi-home='.length)===location.origin;
 contextBridge.exposeInMainWorld('riichiDesktop',{remember:home,network:home,group:!home,tileStyles:true});
 contextBridge.exposeInMainWorld('riichiNativeRequest',(action,fields)=>ipcRenderer.invoke('riichi-desktop',action,fields));
}
