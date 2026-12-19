using System;
using System.IO;
using System.Text;
using System.Windows.Forms;
using System.Diagnostics;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
class Ling : Form {
  static string dir=AppDomain.CurrentDomain.BaseDirectory;
  static string root=Path.GetFullPath(Path.Combine(dir,".."));
  static bool test=Array.IndexOf(Environment.GetCommandLineArgs(),"--smoke")>=0;
  static string log=Path.Combine(dir,test?"test.log":"startup.log");
  Process server;
  WebView2 view=new WebView2();
  CoreWebView2Frame music;
  string origin;
  static void Log(string s){File.AppendAllText(log,DateTime.Now.ToString("s")+" "+s+Environment.NewLine);}
  [STAThread] static void Main(){
    Application.EnableVisualStyles();
    bool first;
    using(var mutex=new System.Threading.Mutex(true,"Local\\LingCompat"+(test?"Test":""),out first)){
      if(!first){MessageBox.Show("翎兼容版已经打开，请检查任务栏。");return;}
      try{Log("starting");Application.Run(new Ling());}catch(Exception ex){Log(ex.ToString());if(!test)MessageBox.Show(ex.Message);Environment.ExitCode=1;}
    }
  }
  Ling(){
    Text="翎 · 正在启动…"; Width=1280;Height=820;StartPosition=FormStartPosition.CenterScreen;
    Icon=System.Drawing.Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    view.Dock=DockStyle.Fill;Controls.Add(view);
    if(test){ShowInTaskbar=false;Opacity=0;}
    Shown+=async (s,e)=>{try{await Start();}catch(Exception ex){Fail(ex.ToString());}};
    FormClosed+=(s,e)=>{if(server!=null && !server.HasExited){server.StandardInput.Close();server.WaitForExit(4000);}Log("closed");};
  }
  void Fail(string s){Log(s);Environment.ExitCode=1;if(!test)MessageBox.Show(s,"翎 · 启动失败");Close();}
  async Task Start(){
    var data=test?Path.Combine(dir,"test-data"):Path.Combine(root,"data");
    var info=new ProcessStartInfo(@"H:\Program Files\nodejs\node.exe", "desktop\\compat-server.cjs \""+data+"\""+(test?" test":""));
    if(!File.Exists(info.FileName))info.FileName="node.exe";
    info.WorkingDirectory=root;info.UseShellExecute=false;info.CreateNoWindow=true;
    info.RedirectStandardInput=info.RedirectStandardOutput=info.RedirectStandardError=true;
    info.StandardOutputEncoding=info.StandardErrorEncoding=Encoding.UTF8;
    server=Process.Start(info);var err=server.StandardError.ReadToEndAsync();
    var line=server.StandardOutput.ReadLineAsync();if(await Task.WhenAny(line,Task.Delay(20000))!=line)throw new Exception("本地服务启动超时");
    var url=await line;if(url==null)throw new Exception(await err);
    var uri=new Uri(url);if(uri.Host!="127.0.0.1" || uri.Scheme!="http")throw new Exception("本地地址错误");
    origin=uri.GetLeftPart(UriPartial.Authority);Log("service ready");
    var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(dir,test?"test-profile":"profile"));
    await view.EnsureCoreWebView2Async(env);var web=view.CoreWebView2;
    web.NavigationStarting+=(s,e)=>{if(!e.Uri.StartsWith(origin+"/"))e.Cancel=true;};
    web.NewWindowRequested+=(s,e)=>{e.Handled=true;if(e.IsUserInitiated&&e.Uri.StartsWith("https://"))Process.Start(e.Uri);};
    web.FrameCreated+=(s,e)=>{var f=e.Frame;f.NavigationStarting+=(o,a)=>{if(f.Name=="ling-music-player" && (a.Uri.StartsWith("https://music.163.com/outchain/player?")||a.Uri.StartsWith("https://open.spotify.com/embed/")))music=f;else if(music==f)music=null;};};
    web.WebMessageReceived+=Volume;
    await web.AddScriptToExecuteOnDocumentCreatedAsync("if(window===top && location.origin==='"+origin+"'){window.lingMusic={setVolume:v=>new Promise(resolve=>{const id=crypto.randomUUID();const done=e=>{if(e.data.id===id){clearTimeout(timer);chrome.webview.removeEventListener('message',done);resolve(e.data.ok)}};const timer=setTimeout(()=>{chrome.webview.removeEventListener('message',done);resolve(false)},2000);chrome.webview.addEventListener('message',done);chrome.webview.postMessage(id+':'+v)})}} ");
    web.NavigationCompleted+=async (s,e)=>{
      if(!e.IsSuccess){Fail(e.WebErrorStatus.ToString());return;}
      Text="翎 · 写作工作台"; Log("window ready");
      if(test){try{for(int i=0;i<50;i++){await Task.Delay(150);if(await web.ExecuteScriptAsync("!!document.querySelector('[data-plugin-action=\"music-companion:open\"]') && !!window.lingMusic")=="true"){await web.ExecuteScriptAsync("document.querySelector('[data-plugin-action=\"music-companion:open\"]').click()");if(await web.ExecuteScriptAsync("document.querySelector('.lm-card').offsetWidth>0")=="true"){Log("PASS music panel");Close();return;}}}Fail("No music panel");}catch(Exception ex){Fail(ex.Message);}}
    };
    web.Navigate(url);
  }
  async void Volume(object sender,CoreWebView2WebMessageReceivedEventArgs args){
    try{if(!args.Source.StartsWith(origin+"/"))return;var a=args.TryGetWebMessageAsString().Split(':');Guid id;int v;
      if(a.Length!=2||!Guid.TryParse(a[0],out id)||!int.TryParse(a[1],out v)||v<0||v>100)return;
      bool ok=music!=null && await music.ExecuteScriptAsync("("+File.ReadAllText(Path.Combine(dir,"volume.js"))+")("+v+"/100)")=="true";
      view.CoreWebView2.PostWebMessageAsJson("{\"id\":\""+id+"\",\"ok\":"+(ok?"true":"false")+"}");
    }catch(Exception ex){Log(ex.Message);}
  }
}
