using System;
using System.IO;
using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using System.Threading;
class Start {
#if LOCAL_CONSOLE
 static readonly bool consoleMode=true;
#else
 static readonly bool consoleMode=false;
#endif
 static string root=AppDomain.CurrentDomain.BaseDirectory;
 static string Q(string s){return "\""+s+"\"";}
 static ProcessStartInfo Info(string exe,string args,string profile){
  var p=new ProcessStartInfo(exe,args){UseShellExecute=false,WorkingDirectory=root,CreateNoWindow=true};
  p.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
  p.EnvironmentVariables["LING_DESKTOP_USERDATA"]=profile;
  p.EnvironmentVariables["LING_DESKTOP_DATA"]=Path.Combine(profile,"data");
  p.EnvironmentVariables["TMP"]=p.EnvironmentVariables["TEMP"]=Path.Combine(profile,"temp");return p;
 }
 [STAThread]static int Main(string[] args){
  if(consoleMode)Console.OutputEncoding=new UTF8Encoding(false);
  bool test=Array.IndexOf(args,"--check")>=0;
  var profile=Path.Combine(root,test?"check-profile":"书房数据");var exe=Path.Combine(root,"win-unpacked","翎.exe");
  try{
   Directory.CreateDirectory(Path.Combine(profile,"temp"));
    FileStream gate;
    try {gate=new FileStream(Path.Combine(profile,"running.lock"),FileMode.OpenOrCreate,FileAccess.Write,FileShare.None);}
    catch(IOException ex){
     if((ex.HResult & 65535)!=32)throw;
      if(consoleMode)Console.Error.WriteLine("这间书房已打开，请先退出另一个窗口。");
      else if(!test)MessageBox.Show("这间书房已打开。请切回原窗口；若刚关闭，请等待保存完成后再试。","翎 · 书房正在使用");
     return 2;
    }
    using(gate){
    var log=Path.Combine(profile,"启动.log");
    string edge=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),"Microsoft","Edge","Application","msedge.exe");
    if(!File.Exists(edge))edge=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),"Microsoft","Edge","Application","msedge.exe");
    var marker=Path.Combine(profile,"compat-mode.txt");
    bool retry=Array.IndexOf(args,"--retry-electron")>=0 || (!consoleMode && !test && (Control.ModifierKeys & Keys.Shift)!=0);
    bool compat=File.Exists(edge) && (File.Exists(marker) || Array.IndexOf(args,"--compat")>=0);
#if WEBVIEW_HOST
    compat=true;
#endif
    if(!consoleMode && !test && (retry || !compat)){
     using(var app=Process.Start(Info(exe,"--user-data-dir="+Q(profile),profile))){
      app.WaitForExit();
      if(app.ExitCode!=unchecked((int)0x80000003)){
       if(app.ExitCode==0 && retry && File.Exists(marker))File.Delete(marker);
       return app.ExitCode;
      }
      if(File.Exists(edge))File.WriteAllText(marker,"Electron 0x80000003. Hold Shift at launch to retry Electron.");
      File.AppendAllText(log,"Electron 0x80000003; switching to local app mode\r\n");
     }
    }
#if !WEBVIEW_HOST
    if(!consoleMode && !test && !File.Exists(edge))throw new Exception("未找到备用的 Edge 引擎。请改用本机书房入口。");
#endif
    var script=Path.Combine(root,"win-unpacked","resources","app.asar.unpacked","src","server.mjs");
    var srv=Info(exe,Q(script)+" --host 127.0.0.1 --port 0 --data "+Q(Path.Combine(profile,"data")),profile);
    srv.EnvironmentVariables["ELECTRON_RUN_AS_NODE"]="1";srv.EnvironmentVariables["LING_PARENT_PIPE"]="1";srv.EnvironmentVariables["LING_DESKTOP"]="1";
    srv.RedirectStandardInput=srv.RedirectStandardOutput=srv.RedirectStandardError=true;srv.StandardOutputEncoding=srv.StandardErrorEncoding=Encoding.UTF8;
    using(var service=Process.Start(srv)){
     try{
      var errors=service.StandardError.ReadToEndAsync();
      var uri=ReadServiceAddress(service.StandardOutput,errors);
      var url=uri.AbsoluteUri;
      var ready=new ManualResetEventSlim(false);
      var receipts=new System.Collections.Concurrent.BlockingCollection<string>();
      var output=System.Threading.Tasks.Task.Run(()=>{string s;while((s=service.StandardOutput.ReadLine())!=null){
       if(s=="[ling] UI_READY")ready.Set();
       if(s.StartsWith("[ling] saved ") || s.StartsWith("[ling] unsaved "))receipts.Add(s);
      }});
      if(test){
       using(var client=new System.Net.WebClient()){
        client.Encoding=Encoding.UTF8;
        var plugins=client.DownloadString(url.TrimEnd('/')+"/api/plugins");
        if(!plugins.Contains("music-companion")||!plugins.Contains("editor-richtext"))throw new Exception("插件未就绪");
       }
       StopService(service);
       return 0;
      }
      if(consoleMode){
       Console.WriteLine("翎 · 本机书房\n请在这台电脑的浏览器中打开：\n\n"+uri.AbsoluteUri+"\n\n写作时请保留本窗口。确认已保存并关闭网页后，输入 exit 回车退出。");
       var input=System.Threading.Tasks.Task.Run(()=>Console.ReadLine());bool shown=false;
       while(!service.HasExited){
        if(!shown && ready.IsSet){shown=true;Console.WriteLine("[UI_READY] 写作界面已就绪");}
        if(!input.Wait(200))continue;
        if(input.Result==null)return 1;
        if(input.Result.Trim().Equals("exit",StringComparison.OrdinalIgnoreCase)){
         string token=Guid.NewGuid().ToString("N");
         service.StandardInput.WriteLine("prepare-exit "+token);service.StandardInput.Flush();
         var clock=Stopwatch.StartNew();bool saved=false;
         while(clock.ElapsedMilliseconds<15000 && !service.HasExited){
          string receipt;if(!receipts.TryTake(out receipt,200))continue;
          if(receipt=="[ling] unsaved "+token)break;
          if(receipt=="[ling] saved "+token){saved=true;break;}
         }
         if(saved){
          StopService(service);
          return 0;
         }
         Console.Error.WriteLine("[SAVE_PENDING] 保存未确认，书房仍在运行。请检查磁盘空间和写入权限，保留原稿，再输入 exit 重试。");
        }
        input=System.Threading.Tasks.Task.Run(()=>Console.ReadLine());
       }
       throw new Exception("本机书库意外停止，请重新启动。");
      }
#if WEBVIEW_HOST
      Application.EnableVisualStyles();
      Application.SetCompatibleTextRenderingDefault(false);
      using(var form=new StudyWindow(uri,profile,service,ready,receipts)){
       Application.Run(form);
       StopService(service);
       return form.Result;
      }
#else
      var browser=Info(edge,"--no-first-run --disable-background-mode --no-default-browser-check --user-data-dir="+Q(Path.Combine(profile,"兼容窗口"))+" --app="+url,profile);
      using(var window=Process.Start(browser)){
       for(int i=0;i<60 && !window.HasExited && !service.HasExited && !ready.IsSet;i++)ready.Wait(250);
       if(service.HasExited)throw new Exception("本地书库意外退出，请重启翎。");
       if(!ready.IsSet){
        File.AppendAllText(log,DateTime.Now.ToString("s")+" UI readiness timeout\r\n");
        MessageBox.Show("尚未收到写作界面的就绪确认。如果窗口空白，请在本机浏览器打开：\n\n"+uri.AbsoluteUri+"\n\n使用浏览器写作期间请保留此提示和兼容窗口。保存并结束写作后再点确定。","翎 · 本机书房已启动");
       }else File.AppendAllText(log,DateTime.Now.ToString("s")+" UI ready\r\n");
        window.WaitForExit();return window.ExitCode;
       }
#endif
     }finally{if(!service.HasExited){service.StandardInput.Close();if(!service.WaitForExit(10000))service.Kill();}}
    }
   }
  }catch(Exception e){if(consoleMode)Console.Error.WriteLine(e.Message);else if(test)File.WriteAllText(Path.Combine(profile,"error.log"),e.ToString());else MessageBox.Show("请确认没有重复启动，且程序目录可写。\n"+e.Message,"翎 · 启动失败");return 1;}
 }
 static Uri ReadServiceAddress(StreamReader output,System.Threading.Tasks.Task<string> errors){
  const string prefix="本地地址：";
  var clock=Stopwatch.StartNew();
  while(true){
   var remaining=20000-clock.ElapsedMilliseconds;
   if(remaining<=0)throw new TimeoutException("本地书库启动超时");
   var line=output.ReadLineAsync();
   if(!line.Wait((int)remaining))throw new TimeoutException("本地书库启动超时");
   if(line.Result==null){
    string detail=errors.Wait(500)?errors.Result.Trim():"";
    throw new IOException("本地书库未返回启动地址。"+(detail.Length==0?"":"\n"+detail));
   }
   var text=line.Result.Trim();
   if(!text.StartsWith(prefix,StringComparison.Ordinal))continue;
   string raw=text.Substring(prefix.Length);
   Uri uri;
   if(!Regex.IsMatch(raw,@"\Ahttp://127\.0\.0\.1:[0-9]{1,5}/?\z") || !Uri.TryCreate(raw,UriKind.Absolute,out uri) ||
      uri.Scheme!="http" || uri.Host!="127.0.0.1" || uri.Port<1 || uri.UserInfo.Length!=0 ||
      uri.AbsolutePath!="/" || uri.Query.Length!=0 || uri.Fragment.Length!=0)throw new IOException("本机地址错误");
   return uri;
  }
 }
 static void StopService(Process service){
  if(!service.HasExited){
   service.StandardInput.Close();
   if(!service.WaitForExit(10000))throw new Exception("书库关闭超时，请检查书稿和备份。");
  }
  if(service.ExitCode!=0)throw new Exception("书库关闭异常，请检查书稿和备份。");
 }
}
