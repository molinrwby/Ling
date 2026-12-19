using System;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class StudyWindow : Form {
 readonly Uri address;
 readonly string profile;
 readonly Process service;
 readonly ManualResetEventSlim ready;
 readonly BlockingCollection<string> receipts;
 readonly WebView2 view=new WebView2 { Dock=DockStyle.Fill };
 readonly Label message=new Label { Dock=DockStyle.Fill,TextAlign=ContentAlignment.MiddleCenter,Text="正在打开本机书房…" };
 readonly System.Windows.Forms.Timer serviceWatch=new System.Windows.Forms.Timer { Interval=500 };
 bool closing,allowClose,maximized,serviceLost;
 const string StudyTitle="翎 · 本机书房";
 const string DisconnectedTitle="翎 · 书库已停止，未保存内容请先另存";
 public int Result=1;
 public StudyWindow(Uri uri,string dir,Process server,ManualResetEventSlim ui,BlockingCollection<string> replies){
  address=uri;profile=dir;service=server;ready=ui;receipts=replies;
  Text=StudyTitle;StartPosition=FormStartPosition.CenterScreen;MinimumSize=new Size(720,480);
  var area=Screen.PrimaryScreen.WorkingArea;Size=new Size(Math.Min(1350,area.Width),Math.Min(910,area.Height));
  RestoreWindow();
  Resize+=(s,e)=>{if(WindowState!=FormWindowState.Minimized)maximized=WindowState==FormWindowState.Maximized;};
  Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
  Controls.Add(view);Controls.Add(message);message.BringToFront();
  Shown+=Open;FormClosing+=Save;
  serviceWatch.Tick+=(s,e)=>{
   if(!service.HasExited)return;
   serviceWatch.Stop();serviceLost=true;
   Log("local library service stopped; editor kept open");
   if(!closing)Text=DisconnectedTitle;
#if WINDOW_TEST
   if(Environment.GetEnvironmentVariable("LING_WINDOW_TEST_SERVICE_STOP")=="1")VerifyServiceStopForTest();
#endif
  };
  Disposed+=(s,e)=>serviceWatch.Dispose();
  serviceWatch.Start();
 }
 string WindowStateFile { get { return Path.Combine(profile,"webview-window.txt"); } }
 void RestoreWindow(){
  try{
   var fields=File.ReadAllText(WindowStateFile).Trim().Split(',');
   int width,height;bool max;
   if(fields.Length!=3 || !int.TryParse(fields[0],out width) || !int.TryParse(fields[1],out height) || !bool.TryParse(fields[2],out max))return;
   var area=Screen.PrimaryScreen.WorkingArea;
   if(width>=720 && width<=16384 && height>=480 && height<=16384)Size=new Size(Math.Min(width,area.Width),Math.Min(height,area.Height));
   maximized=max;
   if(max)WindowState=FormWindowState.Maximized;
  }catch(IOException){}catch(UnauthorizedAccessException){}
 }
 void SaveWindow(){
  try{
   var bounds=WindowState==FormWindowState.Normal?Bounds:RestoreBounds;
   File.WriteAllText(WindowStateFile,bounds.Width+","+bounds.Height+","+maximized);
  }catch(IOException){}catch(UnauthorizedAccessException){}
 }
 void Log(string s){try{File.AppendAllText(Path.Combine(profile,"窗口.log"),DateTime.Now.ToString("s")+" "+s+Environment.NewLine);}catch(IOException){}}
 internal static Uri MusicExternalLink(Uri study,string source,string target,bool userInitiated){
  Uri from,to;
  if(!userInitiated || !Uri.TryCreate(source,UriKind.Absolute,out from) ||
     from.GetLeftPart(UriPartial.Authority)!=study.GetLeftPart(UriPartial.Authority) ||
     !Uri.TryCreate(target,UriKind.Absolute,out to) || to.Scheme!=Uri.UriSchemeHttps ||
     !to.IsDefaultPort || to.UserInfo.Length!=0)return null;
  return to.Host=="music.163.com" || to.Host=="open.spotify.com" ? to : null;
 }
 async void Open(object sender,EventArgs e){
  try{
   Log("WebView2 initializing");
   var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(profile,"WebView2"));
   if(IsDisposed)return;
   await view.EnsureCoreWebView2Async(env);
   if(IsDisposed)return;
   var core=view.CoreWebView2;
   core.Settings.AreHostObjectsAllowed=false;
   core.Settings.IsWebMessageEnabled=false;
   core.NavigationStarting+=(s,a)=>{Uri u;if(!Uri.TryCreate(a.Uri,UriKind.Absolute,out u)||u.GetLeftPart(UriPartial.Authority)!=address.GetLeftPart(UriPartial.Authority))a.Cancel=true;};
   core.NewWindowRequested+=(s,a)=>{
    a.Handled=true;
    if(closing)return;
    try{
     var frame=a.OriginalSourceFrameInfo;
     var target=MusicExternalLink(address,frame==null?null:frame.Source,a.Uri,a.IsUserInitiated);
     if(target!=null)Process.Start(new ProcessStartInfo(target.AbsoluteUri){UseShellExecute=true});
    }catch(Exception ex){Log("open external music link failed: "+ex.GetType().Name);}
   };
#if WINDOW_TEST
   // The probe may close the test service pipe instead of closing the window.
   // Only the isolated test build can request native close from the fixture.
   Log("test window initial "+WindowState);
   core.DocumentTitleChanged+=(s,a)=>{
    if(core.DocumentTitle=="LING_TEST_CLOSE")BeginInvoke(new Action(()=>{
     if(Environment.GetEnvironmentVariable("LING_WINDOW_TEST_SERVICE_STOP")=="1"){
      service.StandardInput.Close();return;
     }
     if(WindowState==FormWindowState.Normal){
      var area=Screen.FromControl(this).WorkingArea;
      Size=new Size(Math.Max(MinimumSize.Width,Math.Min(960,area.Width)),Math.Max(MinimumSize.Height,Math.Min(640,area.Height)));
     }
     WindowState=FormWindowState.Maximized;Close();
    }));
   };
#endif
   core.NavigationCompleted+=(s,a)=>{Log("navigation "+a.WebErrorStatus);if(a.IsSuccess){Result=0;message.Visible=false;view.Focus();}else{Result=1;message.Text="书房加载失败："+a.WebErrorStatus+"。请关闭并改用本机书房入口。";message.Visible=true;}};
   core.ProcessFailed+=(s,a)=>Log("process failed "+a.ProcessFailedKind);
   core.Navigate(address.AbsoluteUri);
  }catch(Exception ex){Log(ex.ToString());message.Text="无法打开独立窗口，请安装 Microsoft WebView2 运行时，或关闭后使用本机书房入口。\n"+ex.Message;}
 }
 bool Flush(){
  string token=Guid.NewGuid().ToString("N");service.StandardInput.WriteLine("prepare-exit "+token);service.StandardInput.Flush();
  var clock=Stopwatch.StartNew();while(clock.ElapsedMilliseconds<10000&&!service.HasExited){
   string line;if(!receipts.TryTake(out line,200))continue;
   if(line=="[ling] saved "+token)return true;
   if(line=="[ling] unsaved "+token)return false;
  }return false;
 }
#if WINDOW_TEST
 async void VerifyServiceStopForTest(){
  try{
   var preserved=await view.CoreWebView2.ExecuteScriptAsync("Boolean(document.querySelector('.ProseMirror')?.textContent.includes('跨进程验收rich'))");
   if(preserved!="true" || Text!=DisconnectedTitle || !view.Enabled)throw new Exception("Editor or notice missing after service stopped");
   Log("test service stop: editor preserved and notice displayed");
  }catch(Exception ex){Log(ex.Message);Result=1;}
  allowClose=true;Close();
 }
#endif
 static void ObserveLateFailure(Task<string> read){
  read.ContinueWith(t=>{var ignored=t.Exception;},TaskContinuationOptions.OnlyOnFaulted);
 }
 internal static async Task<string> ReadEditorReceipt(Func<string,Task<string>> execute, int timeoutMs){
  using(var cancellation=new CancellationTokenSource()){
   var deadline=Task.Delay(timeoutMs,cancellation.Token);
   var key=Guid.NewGuid().ToString("N");
   var poll="window.__lingExitResult?.id==='"+key+"' ? window.__lingExitResult.value : null";
   var script="(()=>{const a=window.lingApp;if(!a)return false;if(!a.getState().activeChapterId)return true;const receipt={id:'"+key+"',value:null};window.__lingExitResult=receipt;Promise.resolve(a.saveCurrent()).then(ok=>receipt.value=!!ok,()=>receipt.value=false);return 'pending'})()";
   try{
    while(true){
     var read=execute(script);
     if(await Task.WhenAny(read,deadline)!=read){
      // Observe a late failure without waiting for an unresponsive renderer.
      ObserveLateFailure(read);
      throw new TimeoutException("编辑器保存确认超时");
     }
     var status=await read;
     if(script==poll ? status!="null" : status!="\"pending\"")return status;
     script=poll;
     if(await Task.WhenAny(Task.Delay(100),deadline)==deadline)throw new TimeoutException("编辑器保存确认超时");
    }
   }finally{cancellation.Cancel();}
  }
 }
 async void Save(object sender,FormClosingEventArgs e){
  if(allowClose)return;
  e.Cancel=true;if(closing)return;closing=true;view.Enabled=false;Text="翎 · 正在保存…";
  try{
   if(ready.IsSet && view.CoreWebView2!=null){
    string status=await ReadEditorReceipt(view.CoreWebView2.ExecuteScriptAsync,5000);
    if(status!="true")throw new IOException("编辑器尚未确认保存");
   }
   if(!await Task.Run(()=>Flush()))throw new IOException("本机书库尚未确认保存");
   Log("saved before close");allowClose=true;
  }catch(Exception ex){
   Log("save failed "+ex.Message);
   allowClose=MessageBox.Show("未确认保存。建议选‘否’，复制正文另存后再试。仍要退出吗？","翎 · 可能丢失修改",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes;
  }
  if(allowClose){SaveWindow();BeginInvoke(new Action(Close));}else{closing=false;view.Enabled=true;Text=serviceLost?DisconnectedTitle:StudyTitle;view.Focus();}
 }
}
