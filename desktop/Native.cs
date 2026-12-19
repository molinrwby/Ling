using System;
using System.IO;
using System.Drawing;
using System.Linq;
using System.Text;
using System.Net;
using System.Threading.Tasks;
using System.Collections.Generic;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public class Chapter {
 public string title,content="";
 public override string ToString(){return title;}
}
public class Book {
 public string title;
 public List<Chapter> chapters=new List<Chapter>();
 public override string ToString(){return title;}
}
public class Shelf {
 public List<Book> books=new List<Book>();
 public int book,chapter;
}
class Library : IDisposable {
 readonly FileStream gate;
 public readonly string path;
 public Shelf data;
 public static JavaScriptSerializer Json(){return new JavaScriptSerializer { MaxJsonLength=int.MaxValue };}
 public Library(string root){
  Directory.CreateDirectory(root); path=Path.Combine(root,"书库.json");
  gate=new FileStream(path+".lock",FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);
  if(File.Exists(path)){
   data=Json().Deserialize<Shelf>(File.ReadAllText(path));
   if(data==null||data.books.Count==0||data.books.Any(b=>b.chapters.Count==0))throw new InvalidDataException("书库结构不完整，未覆盖原文件。请检查书库备份。 ");
  }else{
   if(File.Exists(path+".bak"))throw new IOException("发现备份但缺少主书库，请先复制备份恢复书库。");
   data=new Shelf();data.books.Add(new Book{title="我的第一本书",chapters={new Chapter{title="第一章"}}});Save();
  }
 }
 public void Save(){
  var tmp=path+".new";
  var bytes=new UTF8Encoding(false,true).GetBytes(Json().Serialize(data));
  using(var f=new FileStream(tmp,FileMode.Create,FileAccess.Write,FileShare.None)){f.Write(bytes,0,bytes.Length);f.Flush(true);}
  if(File.Exists(path))File.Replace(tmp,path,path+".bak");else File.Move(tmp,path);
 }
 public static void Export(Book b,string output){File.WriteAllText(output,b.title+"\r\n\r\n"+string.Join("\r\n\r\n",b.chapters.Select(c=>c.title+"\r\n\r\n"+c.content)),new UTF8Encoding(true));}
 public void Dispose(){gate.Dispose();}
}
class Transfer {
 readonly CookieContainer cookies=new CookieContainer();
 readonly string host;
 public Transfer(string url){host=url.TrimEnd('/');}
 async Task<Dictionary<string,object>> Call(string endpoint,object body){
  var r=(HttpWebRequest)WebRequest.Create(host+"/api/"+endpoint);r.CookieContainer=cookies;r.AllowAutoRedirect=false;r.Headers["Origin"]=host;
  if(body!=null){r.Method="POST";r.ContentType="application/json";var bytes=Encoding.UTF8.GetBytes(Library.Json().Serialize(body));r.ContentLength=bytes.Length;using(var s=await r.GetRequestStreamAsync())await s.WriteAsync(bytes,0,bytes.Length);}
  using(var res=(HttpWebResponse)await r.GetResponseAsync())using(var sr=new StreamReader(res.GetResponseStream())){
   if((int)res.StatusCode>=300)throw new IOException("服务器地址发生跳转，请确认地址。");
   return Library.Json().Deserialize<Dictionary<string,object>>(await sr.ReadToEndAsync());
  }
 }
 public Task Login(string user,string pass){return Call("auth/login",new {username=user,password=pass});}
 public Task Logout(){return Call("auth/logout",new {});}
 public async Task<Dictionary<string,object>[]> List(){return ((System.Collections.IEnumerable)(await Call("library",null))["books"]).Cast<Dictionary<string,object>>().ToArray();}
 public async Task<Book> Download(Dictionary<string,object> b){
  var copy=new Book{title=(string)b["title"]};
  foreach(Dictionary<string,object> c in (System.Collections.IEnumerable)b["chapters"]){var ch=(Dictionary<string,object>)(await Call("chapters/"+Uri.EscapeDataString((string)c["id"]),null))["chapter"];copy.chapters.Add(new Chapter{title=(string)ch["title"],content=(string)ch["content"]??""});}
  if(copy.chapters.Count==0)copy.chapters.Add(new Chapter{title="第一章"});return copy;
 }
 public async Task Upload(Book b){
  var book=(Dictionary<string,object>)(await Call("books",new {title=b.title,defaultDocType="plain"}))["book"];
  foreach(var ch in b.chapters)await Call("books/"+Uri.EscapeDataString((string)book["id"])+"/chapters",new {title=ch.title,content=ch.content,docType="plain"});
 }
}
sealed class Writer:Form {
 readonly Color ink=Color.FromArgb(26,70,60), paper=Color.FromArgb(252,251,247);
 readonly Library lib;
 Shelf shelf{get{return lib.data;}}
 Book current{get{return shelf.books[shelf.book];}}
 Chapter active{get{return current.chapters[shelf.chapter];}}
 readonly ComboBox books=new ComboBox{Dock=DockStyle.Top,DropDownStyle=ComboBoxStyle.DropDownList};
 readonly ListBox chapters=new ListBox{Dock=DockStyle.Fill,BorderStyle=BorderStyle.None,IntegralHeight=false,DrawMode=DrawMode.OwnerDrawFixed,ItemHeight=44};
 readonly RichTextBox text=new RichTextBox{Dock=DockStyle.Fill,BorderStyle=BorderStyle.None,DetectUrls=false,HideSelection=false,MaxLength=int.MaxValue,AcceptsTab=true};
 readonly TextBox title=new TextBox{Dock=DockStyle.Top,BorderStyle=BorderStyle.None,MaxLength=120};
 readonly Label info=new Label{Dock=DockStyle.Bottom,Height=36,TextAlign=ContentAlignment.MiddleLeft};
 readonly Panel side=new Panel{Dock=DockStyle.Left,Width=252,Padding=new Padding(16,22,16,14)};
 readonly Timer timer=new Timer{Interval=750};
 bool changing,dirty,busy;
 static Font Face(string name,float size,bool bold=false){return new Font(name,size,bold?FontStyle.Bold:FontStyle.Regular);}
 ToolStripMenuItem Item(string name,Keys key,Action action){var i=new ToolStripMenuItem(name);i.ShortcutKeys=key;i.Click+=(s,e)=>action();return i;}
 Button Btn(string label,Action action){var b=new Button{Text=label,Height=38,FlatStyle=FlatStyle.Flat,ForeColor=Color.White,BackColor=ink,Dock=DockStyle.Bottom};b.FlatAppearance.BorderSize=0;b.Click+=(s,e)=>action();return b;}
 Writer(Library l){
  lib=l;Text="翎 · 本地写作";Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);Font=Face("Microsoft YaHei UI",10);Size=new Size(1150,790);MinimumSize=new Size(780,510);StartPosition=FormStartPosition.CenterScreen;BackColor=paper;ForeColor=ink;
  var menu=new MenuStrip{BackColor=ink,ForeColor=Color.White,Font=Font,Padding=new Padding(14,9,14,9),Renderer=new ToolStripProfessionalRenderer(new Palette())};
  var file=new ToolStripMenuItem("书稿");file.DropDownItems.AddRange(new ToolStripItem[]{Item("新建书籍",Keys.Control|Keys.Shift|Keys.N,NewBook),Item("修改书名",Keys.None,Rename),Item("新建章节",Keys.Control|Keys.N,NewChapter),Item("章节上移",Keys.Alt|Keys.Up,()=>MoveChapter(-1)),Item("章节下移",Keys.Alt|Keys.Down,()=>MoveChapter(1)),Item("导入 UTF-8 文本为新章",Keys.Control|Keys.O,Import),Item("导出全书 TXT",Keys.Control|Keys.E,Export),Item("打开书库文件夹",Keys.None,()=>System.Diagnostics.Process.Start("explorer.exe","\""+Path.GetDirectoryName(lib.path)+"\""))});
  var tools=new ToolStripMenuItem("编辑");tools.DropDownItems.AddRange(new ToolStripItem[]{Item("查找本章",Keys.Control|Keys.F,FindText),Item("增大字号",Keys.Control|Keys.Oemplus,()=>ScaleText(1)),Item("减小字号",Keys.Control|Keys.OemMinus,()=>ScaleText(-1))});
  menu.Items.AddRange(new ToolStripItem[]{file,tools,Item("保存",Keys.Control|Keys.S,()=>SaveNow()),Item("专注  F11",Keys.F11,()=>{side.Visible=!side.Visible;text.Focus();}),Item("云端传稿",Keys.None,Cloud)});MainMenuStrip=menu;
  side.BackColor=chapters.BackColor=Color.FromArgb(232,239,233);chapters.ForeColor=ink;
  var brand=new Label{Text="翎    /    本地书架",Dock=DockStyle.Top,Height=60,Font=Face("Microsoft YaHei UI",15,true)};
  var caption=new Label{Text="章节目录",Dock=DockStyle.Top,Height=52,TextAlign=ContentAlignment.MiddleLeft};
  side.Controls.Add(chapters);side.Controls.Add(caption);side.Controls.Add(books);side.Controls.Add(brand);side.Controls.Add(Btn("＋  新建章节",NewChapter));side.Controls.Add(Btn("＋  新建书籍",NewBook));
  var page=new Panel{Dock=DockStyle.Fill,Padding=new Padding(54,46,54,8)};
  text.BackColor=title.BackColor=paper;text.ForeColor=Color.FromArgb(40,47,45);title.ForeColor=ink;text.Font=Face("Microsoft YaHei",14);title.Font=Face("Microsoft YaHei UI",21,true);info.ForeColor=Color.FromArgb(84,109,98);
  page.Controls.Add(text);page.Controls.Add(new Panel{Dock=DockStyle.Top,Height=32});page.Controls.Add(title);page.Controls.Add(info);Controls.Add(page);Controls.Add(side);Controls.Add(menu);
  chapters.DrawItem+=(s,e)=>{if(e.Index<0||e.Index>=chapters.Items.Count)return;bool on=(e.State&DrawItemState.Selected)!=0;using(var brush=new SolidBrush(on?Color.FromArgb(202,222,209):side.BackColor))e.Graphics.FillRectangle(brush,e.Bounds);var rect=e.Bounds;rect.Inflate(-9,0);TextRenderer.DrawText(e.Graphics,(e.Index+1).ToString("00")+"    "+chapters.Items[e.Index],Font,rect,ink,TextFormatFlags.VerticalCenter|TextFormatFlags.EndEllipsis|TextFormatFlags.NoPrefix);};
  books.SelectedIndexChanged+=(s,e)=>{if(!changing&&books.SelectedIndex>=0)Switch(books.SelectedIndex,0);};
  chapters.SelectedIndexChanged+=(s,e)=>{if(!changing&&chapters.SelectedIndex>=0)Switch(shelf.book,chapters.SelectedIndex);};
  text.TextChanged+=(s,e)=>{if(!changing){active.content=text.Text;Changed();}};
  title.TextChanged+=(s,e)=>{if(!changing){active.title=title.Text.Trim().Length>0?title.Text.Trim():"未命名章节";chapters.Invalidate();Changed();}};
  title.KeyDown+=(s,e)=>{if(e.KeyCode==Keys.Enter){e.SuppressKeyPress=true;text.Focus();}};
  timer.Tick+=(s,e)=>SaveNow();FormClosing+=(s,e)=>{if(busy||dirty&&!SaveNow())e.Cancel=true;};FormClosed+=(s,e)=>timer.Dispose();RefreshBook();
 }
 class Palette:ProfessionalColorTable {public override Color MenuItemSelected{get{return Color.FromArgb(119,151,132);}}public override Color MenuItemBorder{get{return Color.FromArgb(119,151,132);}}}
 void RefreshBook(){changing=true;books.Items.Clear();books.Items.AddRange(shelf.books.ToArray());books.SelectedIndex=shelf.book;chapters.Items.Clear();chapters.Items.AddRange(current.chapters.ToArray());chapters.SelectedIndex=shelf.chapter;title.Text=active.title;text.Text=active.content;text.ClearUndo();changing=false;Status("本地书库");text.Focus();}
 void Status(string label){info.Text=label+"     ·     本章 "+active.content.Count(c=>!char.IsWhiteSpace(c))+" 字     /     全书 "+current.chapters.Count+" 章";Text=current.title+"  ·  翎    "+(dirty?"*":"");}
 void Changed(){dirty=true;timer.Stop();timer.Start();Status("等待保存");}
 bool SaveNow(){timer.Stop();try{lib.Save();dirty=false;Status("已保存到本机  "+DateTime.Now.ToString("HH:mm:ss"));return true;}catch(Exception e){dirty=true;Status("保存失败");MessageBox.Show(this,e.Message+"\n请先导出全书，检查磁盘和写入权限。","未能保存");return false;}}
 void Switch(int b,int c){shelf.book=b;shelf.chapter=c;RefreshBook();SaveNow();}
 void AddBook(Book b){shelf.books.Add(b);Switch(shelf.books.Count-1,0);}
 void AddChapter(Chapter c){current.chapters.Add(c);Switch(shelf.book,current.chapters.Count-1);}
 string Ask(string label,string initial){using(var f=new Form{Text=label,ClientSize=new Size(380,115),Font=Font,StartPosition=FormStartPosition.CenterParent,FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,MinimizeBox=false}){var input=new TextBox{Text=initial,Left=20,Top=16,Width=340,MaxLength=100};var ok=new Button{Text="确定",Left=268,Top=62,Width=92,Height=34,DialogResult=DialogResult.OK};f.Controls.Add(input);f.Controls.Add(ok);f.AcceptButton=ok;input.SelectAll();return f.ShowDialog(this)==DialogResult.OK?input.Text.Trim():"";}}
 void NewBook(){var name=Ask("新建书籍","未命名书籍");if(name!="")AddBook(new Book{title=name,chapters={new Chapter{title="第一章"}}});}
 void Rename(){var name=Ask("修改书名",current.title);if(name!=""){current.title=name;RefreshBook();SaveNow();}}
 void NewChapter(){var name=Ask("新建章节","第 "+(current.chapters.Count+1)+" 章");if(name!="")AddChapter(new Chapter{title=name});}
 void MoveChapter(int step){int to=shelf.chapter+step;if(to<0||to>=current.chapters.Count)return;var ch=active;current.chapters.RemoveAt(shelf.chapter);current.chapters.Insert(to,ch);Switch(shelf.book,to);}
 void ScaleText(int n){text.Font=Face("Microsoft YaHei",Math.Max(10,Math.Min(32,text.Font.Size+n)));}
 void FindText(){var q=Ask("查找本章",text.SelectedText);if(q=="")return;int i=text.Find(q,text.SelectionStart+text.SelectionLength,RichTextBoxFinds.None);if(i<0)i=text.Find(q,0,RichTextBoxFinds.None);if(i<0)MessageBox.Show("本章没有找到这段文字。");else{text.Focus();text.ScrollToCaret();}}
 void Import(){using(var f=new OpenFileDialog{Filter="文本文件|*.txt;*.md"})if(f.ShowDialog()==DialogResult.OK)try{var v=File.ReadAllText(f.FileName,new UTF8Encoding(false,true));if(v.Contains("\0"))throw new IOException("不支持含空字符的文件");AddChapter(new Chapter{title=Path.GetFileNameWithoutExtension(f.FileName),content=v});}catch(Exception e){MessageBox.Show(e.Message);}}
 void Export(){using(var f=new SaveFileDialog{Filter="纯文本|*.txt",FileName=string.Concat(current.title.Split(Path.GetInvalidFileNameChars()))+".txt"})if(f.ShowDialog()==DialogResult.OK)try{if(!f.FileName.EndsWith(".txt",StringComparison.OrdinalIgnoreCase))throw new IOException("请使用 .txt 扩展名");Library.Export(current,f.FileName);Status("全书已导出");}catch(Exception e){MessageBox.Show(e.Message);}}
 void Cloud(){
  using(var f=new Form{Text="云端传稿 · 仅新建副本，不覆盖原书",Font=Font,ClientSize=new Size(490,370),StartPosition=FormStartPosition.CenterParent,FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,MinimizeBox=false}){
   var url=new TextBox{Left=24,Top=45,Width=440,Text="http://127.0.0.1:4317"};var user=new TextBox{Left=24,Top=110,Width=210};var pass=new TextBox{Left=254,Top=110,Width=210,UseSystemPasswordChar=true};
   var connect=Btn("连接并读取书单",()=>{});connect.Dock=DockStyle.None;connect.SetBounds(24,156,440,36);
   var list=new ComboBox{Left=24,Top=218,Width=440,DropDownStyle=ComboBoxStyle.DropDownList};var get=Btn("下载所选书为本地副本",()=>{});var put=Btn("上传当前书为云端副本",()=>{});get.Dock=put.Dock=DockStyle.None;get.SetBounds(24,262,212,38);put.SetBounds(250,262,214,38);get.Enabled=put.Enabled=false;
   var note=new Label{Left=24,Top=312,Width=440,Height=55,Text="只传章节标题和正文，不含排版、历史或插件数据。\nHTTP 未加密，建议使用 HTTPS。"};
   f.Controls.AddRange(new Control[]{new Label{Text="服务器地址",Left=24,Top=16,Width=440},url,new Label{Text="用户名",Left=24,Top=82},new Label{Text="密码",Left=254,Top=82},user,pass,connect,list,get,put,note});
   Transfer api=null;Dictionary<string,object>[] rows=null;
   f.FormClosing+=(s,e)=>{if(busy)e.Cancel=true;};
   Action<bool> wait=v=>{busy=v;f.UseWaitCursor=v;connect.Enabled=!v&&rows==null;get.Enabled=!v&&list.SelectedIndex>=0;put.Enabled=!v&&rows!=null;url.Enabled=user.Enabled=pass.Enabled=!v&&rows==null;list.Enabled=!v;};
   connect.Click+=async(s,e)=>{Uri u;if(!Uri.TryCreate(url.Text.Trim(),UriKind.Absolute,out u)||!(u.Scheme=="https"||u.Scheme=="http")||u.UserInfo!=""||u.PathAndQuery!="/"||u.Fragment!=""){note.Text="请输入服务器根地址。";return;}
    if(u.Scheme=="http"&&!u.IsLoopback&&MessageBox.Show(f,"HTTP 会明文传输账号密码和书稿。仅限测试账号、非敏感内容。仍要连接吗？","未加密连接",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)!=DialogResult.Yes)return;
    wait(true);try{api=new Transfer(u.GetLeftPart(UriPartial.Authority));await api.Login(user.Text.Trim(),pass.Text);rows=await api.List();foreach(var b in rows)list.Items.Add(b["title"]);if(rows.Length>0)list.SelectedIndex=0;note.Text="已连接。上传目标：《"+current.title+"》；每次传稿都会新建副本。";}catch(Exception ex){note.Text=ex.Message;}finally{pass.Clear();wait(false);}};
   get.Click+=async(s,e)=>{wait(true);try{AddBook(await api.Download(rows[list.SelectedIndex]));note.Text="已下载到本地书架。";}catch(Exception ex){note.Text=ex.Message;}finally{wait(false);}};
   put.Click+=async(s,e)=>{if(MessageBox.Show(f,"将《"+current.title+"》上传为新书？","确认上传",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;wait(true);try{await api.Upload(current);note.Text="上传完成。重新连接可刷新书单。";}catch(Exception ex){note.Text="上传中断，云端可能已有部分章节。"+ex.Message;}finally{wait(false);}};
   f.ShowDialog(this);if(api!=null)EndSession(api);
  }
 }
 static async void EndSession(Transfer api){try{await api.Logout();}catch{}}
 static void Check(bool ok){if(!ok)throw new Exception("检查未通过");}
 static async Task Verify(Writer w,string root,string server){
  w.title.Text="序章";w.text.Text="晨光。\n窗外有雨。";await Task.Delay(1100);Check(!w.dirty&&File.ReadAllText(w.lib.path).Contains("晨光"));
  w.AddChapter(new Chapter{title="尾声"});w.text.Text="结尾！";w.MoveChapter(-1);w.AddBook(new Book{title="另一本",chapters={new Chapter{title="第二本首章"}}});w.text.Text="独立稿件";w.books.SelectedIndex=0;w.chapters.SelectedIndex=1;Check(w.text.Text.Contains("窗外有雨")&&w.current.chapters[0].content=="结尾！");
  Library.Export(w.current,Path.Combine(root,"导出.txt"));Check(File.ReadAllText(Path.Combine(root,"导出.txt")).Contains("晨光"));
  if(server!=null){var api=new Transfer(server);await api.Login("writer",Environment.GetEnvironmentVariable("LING_TEST_PASS"));await api.Upload(w.current);var copy=await api.Download((await api.List()).First());Check(copy.chapters.Count==2&&copy.chapters[1].content.Contains("晨光"));await api.Logout();}
 }
 [STAThread] static int Main(string[] args){bool test=args.Contains("--test");string root=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,test?"测试书架":"翎书稿");int code=0;
  try{Application.EnableVisualStyles();ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
   using(var l=new Library(root))using(var w=new Writer(l)){
    if(test){w.ShowInTaskbar=false;w.Opacity=0;w.Shown+=async(s,e)=>{try{await Verify(w,root,Environment.GetEnvironmentVariable("LING_TEST_LOOPBACK")=="yes"?"http://127.0.0.1:4498":null);}catch(Exception ex){File.WriteAllText(Path.Combine(root,"error.log"),ex.ToString());code=1;}finally{w.Close();}};}
    Application.Run(w);
   }
   if(test&&code==0)using(var again=new Library(root)){Check(again.data.books.Count==2&&again.data.books[1].chapters[0].content=="独立稿件"&&again.data.books[0].chapters[1].title=="序章");}
  }catch(Exception ex){if(!test)MessageBox.Show("无法打开本地书库。请确认程序没有重复运行，并放在可写文件夹。\n"+ex.Message,"翎");return 1;}return code;
 }
}
