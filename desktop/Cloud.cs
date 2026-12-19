using System;
using System.IO;
using System.Drawing;
using System.Windows.Forms;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed class Cloud : Form {
  const string Home = "http://127.0.0.1:4317/";
  static bool smoke, diagnostic;
  readonly WebView2 view = new WebView2();
  readonly Label status = new Label();
  readonly Button retry = new Button();
  readonly Timer timeout = new Timer { Interval = 30000 };
  [STAThread] static int Main(string[] args) {
    smoke = Array.IndexOf(args, "--smoke") >= 0;
    diagnostic = Array.IndexOf(args, "--diagnose") >= 0;
    Environment.ExitCode = 1;
    try { Application.EnableVisualStyles(); Application.Run(new Cloud()); }
    catch(Exception ex) { Report(ex.Message); }
    return Environment.ExitCode;
  }
  static void Report(string text) {
    if(smoke || diagnostic) File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"smoke.txt"),text);
    else MessageBox.Show(text,"翎 · 云端版");
  }
  Cloud() {
    Text="翎 · 云端书房    |    127.0.0.1:4317（HTTP 未加密）";
    Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
    Size=new Size(1280,850); MinimumSize=new Size(700,480); StartPosition=FormStartPosition.CenterScreen;
    if(smoke || diagnostic){ShowInTaskbar=false;Opacity=0;}
    var bar=new Panel { Dock=DockStyle.Top,Height=36,BackColor=Color.FromArgb(18,55,46) };
    status.Dock=DockStyle.Fill; status.ForeColor=Color.White; status.TextAlign=ContentAlignment.MiddleLeft;
    status.Text="   正在连接云端书房…";
    retry.Text="重试";retry.Width=88;retry.Dock=DockStyle.Right;retry.Visible=false;
    retry.Click+=(s,e)=>{if(view.CoreWebView2!=null) Navigate();};
    bar.Controls.Add(status);bar.Controls.Add(retry);view.Dock=DockStyle.Fill;
    Controls.Add(view);Controls.Add(bar);
    timeout.Tick+=(s,e)=>Failure("连接超时，请检查网络。请勿在此地址提交敏感内容。");
    Shown+=async(s,e)=>{
      timeout.Start();
      string stage="创建用户配置目录";
      try {
        var profile=smoke?Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"test-profile","LingCloud","Profile"):Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"LingCloud","Profile");
        var portable=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"LingCloud-Profile");
        if(!smoke && Directory.Exists(portable)) profile=portable;
        try { Directory.CreateDirectory(profile); }
        catch(UnauthorizedAccessException) {
          profile=portable;
          Directory.CreateDirectory(profile);
        }
        stage="创建 WebView2 环境";
        var env=await CoreWebView2Environment.CreateAsync(null,profile);
        stage="初始化 WebView2 窗口";
        await view.EnsureCoreWebView2Async(env);
        stage="配置窗口";
        var web=view.CoreWebView2;
        web.Settings.AreHostObjectsAllowed=false;web.Settings.IsWebMessageEnabled=false;
        web.NavigationStarting+=(o,a)=>{if(!a.Uri.StartsWith(Home,StringComparison.OrdinalIgnoreCase))a.Cancel=true;};
        web.NewWindowRequested+=(o,a)=>{a.Handled=true;};
        web.NavigationCompleted+=async(o,a)=>{
          if(IsDisposed)return;
          if(!a.IsSuccess){Failure("连接失败："+a.WebErrorStatus);return;}
          try {
            for(int i=0;i<60&&!IsDisposed;i++) {
              var ready=await web.ExecuteScriptAsync("!!window.lingApp && (!!document.querySelector('input[type=password]') || !!window.lingApp.getState().user)");
              if(ready=="true") {
                timeout.Stop();status.Text="   云端书房   /   HTTP 未加密 · 仅供测试，请勿输入真实密码或敏感稿件";retry.Visible=false;
                Environment.ExitCode=0;if(smoke || diagnostic){Report("PASS: cloud application loaded; profile="+profile);Close();}return;
              }
              await Task.Delay(200);
            }
            if(!IsDisposed)Failure("未加载书房，请确认服务器状态。");
          } catch(Exception ex){if(!IsDisposed) Failure(ex.Message);}
        };
        stage="连接服务器";Navigate();
      } catch(Exception ex){ if(!IsDisposed){Report(stage+"失败：\n"+(diagnostic?ex.ToString():ex.Message));Close();} }
    };
    FormClosed+=(s,e)=>timeout.Dispose();
  }
  void Navigate(){status.Text="   正在连接云端书房…";retry.Visible=false;timeout.Start();view.CoreWebView2.Navigate(Home);}
  void Failure(string text){timeout.Stop();status.Text="   "+text;retry.Visible=true;if(smoke || diagnostic){Report(text);Close();}}
}
